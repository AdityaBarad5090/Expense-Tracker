import asyncio
from collections import OrderedDict
from contextlib import AsyncExitStack
import csv
from datetime import datetime, timedelta, timezone
import io
import os
import re
import sys
import threading
import time
from typing import Any

from bson import ObjectId
from bson.errors import InvalidId
from dotenv import load_dotenv
from google import genai
from google.genai import errors as genai_errors
from google.genai import types
from mcp import ClientSession, StdioServerParameters
from mcp.client.stdio import stdio_client

from pymongo.errors import DuplicateKeyError

from database import (
    budget_alerts_collection,
    budgets_collection,
    ensure_indexes,
    expenses_collection,
    splits_collection,
    users_collection,
)
from email_service import (
    build_budget_alert_email,
    build_monthly_digest_email,
    send_email,
)
import server as mcp_tools_module

load_dotenv()

api_key = os.getenv("GEMINI_API_KEY")

if not api_key:
    raise ValueError("GEMINI_API_KEY is missing from .env")

gemini = genai.Client(api_key=api_key)

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
SERVER_SCRIPT = os.path.join(BASE_DIR, "server.py")

MUTATING_TOOLS = frozenset({
    "add_expense",
    "delete_expense",
    "update_expense",
    "set_monthly_budget",
    "update_monthly_budget",
})


class TTLCache:
    """Thread-safe in-memory TTL cache with namespace-based invalidation."""

    def __init__(self, ttl_seconds: float = 120.0, max_size: int = 256):
        self._ttl_seconds = ttl_seconds
        self._max_size = max_size
        self._lock = threading.Lock()
        self._store: OrderedDict[tuple[Any, ...], tuple[float, Any]] = OrderedDict()

    def get(self, key: tuple[Any, ...]) -> tuple[bool, Any]:
        now = time.monotonic()
        with self._lock:
            entry = self._store.get(key)
            if entry is None:
                return False, None
            expires_at, value = entry
            if now >= expires_at:
                del self._store[key]
                return False, None
            self._store.move_to_end(key)
            return True, value

    def set(self, key: tuple[Any, ...], value: Any) -> None:
        expires_at = time.monotonic() + self._ttl_seconds
        with self._lock:
            self._store[key] = (expires_at, value)
            self._store.move_to_end(key)
            while len(self._store) > self._max_size:
                self._store.popitem(last=False)

    def invalidate_namespaces(
        self,
        *namespaces: str,
        user_id: str | None = None,
    ) -> None:
        ns_set = set(namespaces)
        with self._lock:
            keys_to_delete = [
                k for k in self._store
                if k and k[0] in ns_set and (user_id is None or (len(k) > 1 and k[1] == user_id))
            ]
            for k in keys_to_delete:
                del self._store[k]

    def clear(self) -> None:
        with self._lock:
            self._store.clear()


_cache = TTLCache(ttl_seconds=120.0, max_size=256)


def clear_response_cache() -> None:
    """Clear all cached API responses."""
    _cache.clear()


def _invalidate_for_tool(tool_name: str, user_id: str | None = None) -> None:
    if tool_name in {"add_expense", "delete_expense", "update_expense"}:
        _cache.invalidate_namespaces(
            "expenses", "spending", "budget_status", "ask",
            user_id=user_id,
        )
    elif tool_name in {"set_monthly_budget", "update_monthly_budget"}:
        _cache.invalidate_namespaces(
            "budgets", "budget_status", "ask",
            user_id=user_id,
        )


# Persistent MCP worker state (runs stdio_client in a single dedicated task so
# Anyio cancel scopes are always entered and exited from the same task).
_mcp_queue: asyncio.Queue | None = None
_mcp_worker_task: asyncio.Task | None = None
_mcp_ready_event: asyncio.Event | None = None
_mcp_tool_config: types.GenerateContentConfig | None = None
_mcp_startup_lock: asyncio.Lock | None = None
_mcp_loop: asyncio.AbstractEventLoop | None = None


def _sanitize_tool_schema(schema: dict | None) -> dict | None:
    """Remove internal user_id parameter from MCP schema exposed to Gemini."""
    if not isinstance(schema, dict):
        return schema
    cleaned = dict(schema)
    props = cleaned.get("properties")
    if isinstance(props, dict) and "user_id" in props:
        cleaned["properties"] = {k: v for k, v in props.items() if k != "user_id"}
    required = cleaned.get("required")
    if isinstance(required, list) and "user_id" in required:
        cleaned["required"] = [r for r in required if r != "user_id"]
    return cleaned


def _build_tool_config(mcp_tools) -> types.GenerateContentConfig:
    declarations = [
        types.FunctionDeclaration(
            name=tool.name,
            description=tool.description or "",
            parameters_json_schema=_sanitize_tool_schema(tool.inputSchema),
        )
        for tool in mcp_tools.tools
    ]
    return types.GenerateContentConfig(
        tools=[types.Tool(function_declarations=declarations)],
        temperature=0,
    )


async def _mcp_worker(
    queue: asyncio.Queue,
    ready_event: asyncio.Event,
) -> None:
    global _mcp_tool_config

    server_params = StdioServerParameters(
        command=sys.executable,
        args=[SERVER_SCRIPT],
        cwd=BASE_DIR,
    )

    stack = AsyncExitStack()
    try:
        read, write = await stack.enter_async_context(stdio_client(server_params))
        session = await stack.enter_async_context(ClientSession(read, write))
        await session.initialize()
        mcp_tools = await session.list_tools()
        _mcp_tool_config = _build_tool_config(mcp_tools)
        ready_event.set()

        while True:
            item = await queue.get()
            if item is None:
                return

            tool_name, arguments, future = item
            if future.cancelled():
                continue

            try:
                result = await session.call_tool(tool_name, arguments=arguments)
                if not future.done():
                    future.set_result(result)
            except BaseException as exc:
                if not future.done():
                    future.set_exception(exc)
                return
    except asyncio.CancelledError:
        raise
    except BaseException as exc:
        ready_event.set()
        while not queue.empty():
            pending = queue.get_nowait()
            if pending is None:
                return
            _, _, future = pending
            if not future.done():
                future.set_exception(exc)
    finally:
        await stack.aclose()


async def _ensure_mcp_worker() -> tuple[asyncio.Queue, types.GenerateContentConfig]:
    global _mcp_queue, _mcp_worker_task, _mcp_ready_event, _mcp_startup_lock, _mcp_loop

    loop = asyncio.get_running_loop()
    if _mcp_loop is not loop:
        _mcp_queue = None
        _mcp_worker_task = None
        _mcp_ready_event = None
        _mcp_startup_lock = None
        _mcp_loop = loop

    if _mcp_startup_lock is None:
        _mcp_startup_lock = asyncio.Lock()

    async with _mcp_startup_lock:
        if _mcp_worker_task is None or _mcp_worker_task.done():
            _mcp_queue = asyncio.Queue()
            _mcp_ready_event = asyncio.Event()
            _mcp_worker_task = asyncio.create_task(
                _mcp_worker(_mcp_queue, _mcp_ready_event)
            )
            await _mcp_ready_event.wait()

    if _mcp_queue is None or _mcp_tool_config is None:
        raise RuntimeError("Failed to initialize MCP tool configuration.")

    return _mcp_queue, _mcp_tool_config


async def warm_up_mcp() -> None:
    """Start the persistent MCP session and cache tool declarations at startup."""
    await _ensure_mcp_worker()


async def close_mcp() -> None:
    """Gracefully shut down the persistent MCP session."""
    global _mcp_queue, _mcp_worker_task, _mcp_ready_event, _mcp_tool_config

    if _mcp_worker_task is not None and not _mcp_worker_task.done():
        if _mcp_queue is not None:
            await _mcp_queue.put(None)
        try:
            await asyncio.wait_for(_mcp_worker_task, timeout=5.0)
        except asyncio.TimeoutError:
            _mcp_worker_task.cancel()
            try:
                await _mcp_worker_task
            except asyncio.CancelledError:
                pass

    _mcp_queue = None
    _mcp_worker_task = None
    _mcp_ready_event = None
    _mcp_tool_config = None


async def _call_persistent_mcp_tool(tool_name: str, arguments: dict):
    loop = asyncio.get_running_loop()
    last_exc: Exception | None = None

    for attempt in range(2):
        queue, _ = await _ensure_mcp_worker()
        future = loop.create_future()
        await queue.put((tool_name, arguments, future))
        try:
            return await future
        except Exception as exc:
            last_exc = exc
            if attempt == 1:
                raise
            # Worker may have exited due to broken pipe; ensure fresh worker on retry
            await asyncio.sleep(0.05)

    raise last_exc or RuntimeError("MCP tool call failed.")


GEMINI_MODELS = (
    "gemini-3.1-flash-lite",
    "gemini-3.5-flash-lite",
    "gemini-2.5-flash-lite",
    "gemini-2.5-flash",
)
_TRANSIENT_STATUS_CODES = frozenset({429, 500, 502, 503, 504})


async def _generate_with_fallback(
    contents: list[Any],
    config: types.GenerateContentConfig,
    preferred_model: str | None = None,
):
    """Call Gemini with automatic fallback across fast models on transient errors."""
    models_to_try = list(GEMINI_MODELS)
    if preferred_model and preferred_model in models_to_try:
        models_to_try.remove(preferred_model)
        models_to_try.insert(0, preferred_model)

    last_exc: Exception | None = None
    for model_name in models_to_try:
        try:
            response = await gemini.aio.models.generate_content(
                model=model_name,
                contents=contents,
                config=config,
            )
            return response, model_name
        except genai_errors.APIError as exc:
            last_exc = exc
            if getattr(exc, "code", None) in _TRANSIENT_STATUS_CODES:
                continue
            raise

    raise last_exc or RuntimeError("All Gemini models are currently unavailable.")


async def ask_expense_assistant(
    question: str,
    history: list[Any] | None = None,
    user_id: str = "",
):
    recent_history = list(history or [])[-10:]
    use_cache = len(recent_history) == 0
    cache_key = ("ask", user_id, question.strip())

    if use_cache:
        hit, cached = _cache.get(cache_key)
        if hit:
            return cached

    _, tool_config = await _ensure_mcp_worker()

    contents: list[Any] = [
        "You are an intelligent AI financial assistant. "
        "Analyze expense data returned by MCP tools and provide "
        "clear spending insights. Never invent financial data. "
        "Use only retrieved data.",
    ]

    for item in recent_history:
        if isinstance(item, dict):
            item_role = item.get("role", "user")
            item_text = str(item.get("text", "")).strip()
        else:
            item_role = getattr(item, "role", "user")
            item_text = str(getattr(item, "text", "")).strip()

        if not item_text:
            continue

        gemini_role = "model" if item_role == "assistant" else "user"
        contents.append(
            types.Content(
                role=gemini_role,
                parts=[types.Part.from_text(text=item_text)],
            )
        )

    contents.append(question)

    mutated = False
    active_model: str | None = None

    for _ in range(5):
        response, active_model = await _generate_with_fallback(
            contents=contents,
            config=tool_config,
            preferred_model=active_model,
        )

        if not response.candidates:
            return "Gemini returned no response."

        model_content = response.candidates[0].content
        contents.append(model_content)

        function_calls = [
            part.function_call
            for part in (model_content.parts or [])
            if part.function_call
        ]

        if not function_calls:
            answer = response.text or "No text response."
            if use_cache and not mutated:
                _cache.set(cache_key, answer)
            return answer

        for call in function_calls:
            tool_args = dict(call.args or {})
            if user_id:
                tool_args["user_id"] = user_id

            result = await _call_persistent_mcp_tool(
                call.name,
                arguments=tool_args,
            )

            if call.name in MUTATING_TOOLS:
                mutated = True
                _invalidate_for_tool(call.name, user_id=user_id)

            result_text = "\n".join(
                item.text
                for item in result.content
                if hasattr(item, "text")
            )

            if result.isError:
                result_text = "Tool error: " + result_text

            contents.append(
                types.Content(
                    role="user",
                    parts=[
                        types.Part.from_function_response(
                            name=call.name,
                            response={
                                "result": result_text
                            },
                        )
                    ],
                )
            )

    return "Gemini reached the tool-call limit."


async def close_gemini():
    await gemini.aio.aclose()


def _run_direct_tool(fn, *args, **kwargs):
    ensure_indexes()
    return fn(*args, **kwargs)


async def add_expense_to_database(
    title: str,
    amount: float,
    category: str,
    date: str = "",
    user_id: str = "",
    payment_method: str = "Cash",
):
    result_text = await asyncio.to_thread(
        _run_direct_tool,
        mcp_tools_module.add_expense,
        title=title,
        amount=amount,
        category=category,
        date=date,
        user_id=user_id,
        payment_method=payment_method,
    )

    if not result_text.startswith("Error:"):
        _invalidate_for_tool("add_expense", user_id=user_id)

    return result_text


async def get_expenses_from_database(user_id: str = ""):
    cache_key = ("expenses", user_id, "all")
    hit, cached = _cache.get(cache_key)
    if hit:
        return cached

    result_text = await asyncio.to_thread(
        _run_direct_tool,
        mcp_tools_module.get_expenses,
        user_id=user_id,
    )

    if not result_text.startswith("Error:"):
        _cache.set(cache_key, result_text)

    return result_text


async def delete_expense_from_database(expense_id: str, user_id: str = ""):
    result_text = await asyncio.to_thread(
        _run_direct_tool,
        mcp_tools_module.delete_expense,
        expense_id=expense_id,
        user_id=user_id,
    )

    if result_text.startswith("Error:"):
        raise Exception(result_text)

    _invalidate_for_tool("delete_expense", user_id=user_id)
    return result_text


async def update_expense_in_database(
    expense_id: str,
    amount: float = 0,
    category: str = "",
    user_id: str = "",
    payment_method: str = "",
):
    result_text = await asyncio.to_thread(
        _run_direct_tool,
        mcp_tools_module.update_expense,
        expense_id=expense_id,
        amount=amount,
        category=category,
        user_id=user_id,
        payment_method=payment_method,
    )

    if result_text.startswith("Error:"):
        raise Exception(result_text)

    _invalidate_for_tool("update_expense", user_id=user_id)
    return result_text


async def set_budget_in_database(
    category: str,
    amount: float,
    year: int,
    month: int,
    user_id: str = "",
):
    result_text = await asyncio.to_thread(
        _run_direct_tool,
        mcp_tools_module.set_monthly_budget,
        category=category,
        amount=amount,
        year=year,
        month=month,
        user_id=user_id,
    )

    if result_text.startswith("Error:"):
        raise Exception(result_text)

    _invalidate_for_tool("set_monthly_budget", user_id=user_id)
    await asyncio.to_thread(
        _sync_clear_stale_budget_alerts,
        user_id,
        category,
        year,
        month,
    )
    return result_text


async def update_budget_in_database(
    original_category: str,
    category: str,
    amount: float,
    year: int,
    month: int,
    user_id: str = "",
):
    result_text = await asyncio.to_thread(
        _run_direct_tool,
        mcp_tools_module.update_monthly_budget,
        original_category=original_category,
        category=category,
        amount=amount,
        year=year,
        month=month,
        user_id=user_id,
    )

    if result_text.startswith("Error:"):
        raise Exception(result_text)

    _invalidate_for_tool("update_monthly_budget", user_id=user_id)
    await asyncio.to_thread(
        _sync_clear_stale_budget_alerts,
        user_id,
        category,
        year,
        month,
    )
    return result_text


async def get_budgets_from_database(
    year: int = 0,
    month: int = 0,
    user_id: str = "",
):
    cache_key = ("budgets", user_id, year, month)
    hit, cached = _cache.get(cache_key)
    if hit:
        return cached

    result_text = await asyncio.to_thread(
        _run_direct_tool,
        mcp_tools_module.get_all_budgets,
        year=year,
        month=month,
        user_id=user_id,
    )

    if result_text.startswith("Error:"):
        raise Exception(result_text)

    _cache.set(cache_key, result_text)
    return result_text


async def get_category_spending_from_database(
    start_date: str,
    end_date: str,
    user_id: str = "",
):
    cache_key = ("spending", user_id, start_date, end_date)
    hit, cached = _cache.get(cache_key)
    if hit:
        return cached

    result_text = await asyncio.to_thread(
        _run_direct_tool,
        mcp_tools_module.get_category_wise_spending,
        start_date=start_date,
        end_date=end_date,
        user_id=user_id,
    )

    if result_text.startswith("Error:"):
        raise Exception(result_text)

    _cache.set(cache_key, result_text)
    return result_text


async def check_budget_status_from_database(
    category: str,
    year: int,
    month: int,
    user_id: str = "",
):
    cache_key = ("budget_status", user_id, category.strip().lower(), year, month)
    hit, cached = _cache.get(cache_key)
    if hit:
        return cached

    result_text = await asyncio.to_thread(
        _run_direct_tool,
        mcp_tools_module.check_budget_status,
        category=category,
        year=year,
        month=month,
        user_id=user_id,
    )

    if result_text.startswith("Error:"):
        raise Exception(result_text)

    _cache.set(cache_key, result_text)
    return result_text


DEFAULT_EXPENSE_CATEGORIES = (
    "Food",
    "Travel",
    "Shopping",
    "Entertainment",
    "Health",
    "Other",
)

_KEYWORD_CATEGORY_HINTS = {
    "Food": (
        "lunch", "dinner", "breakfast", "coffee", "tea", "cafe", "restaurant",
        "pizza", "burger", "biryani", "zomato", "swiggy", "grocery", "groceries",
        "milk", "snack", "snacks", "bakery", "food", "meal", "drink",
    ),
    "Travel": (
        "uber", "ola", "rapido", "taxi", "cab", "auto", "bus", "train", "metro",
        "flight", "airline", "fuel", "petrol", "diesel", "gas", "parking", "toll",
        "hotel", "trip", "ticket", "travel",
    ),
    "Shopping": (
        "amazon", "flipkart", "myntra", "shoes", "shirt", "clothes", "jeans",
        "jacket", "electronics", "phone", "laptop", "mall", "store", "shopping",
        "gift", "bag", "watch",
    ),
    "Entertainment": (
        "movie", "cinema", "netflix", "spotify", "prime", "hotstar", "youtube",
        "game", "gaming", "concert", "show", "ticket", "party", "club", "book",
    ),
    "Health": (
        "doctor", "hospital", "clinic", "pharmacy", "medicine", "medical",
        "tablet", "apollo", "dentist", "checkup", "lab", "gym", "fitness",
        "health", "vitamin",
    ),
}


def _fallback_category(title: str, allowed_categories: list[str]) -> str:
    lower_title = title.lower()
    allowed_map = {cat.lower(): cat for cat in allowed_categories}

    for candidate, keywords in _KEYWORD_CATEGORY_HINTS.items():
        if candidate.lower() in allowed_map and any(
            kw in lower_title for kw in keywords
        ):
            return allowed_map[candidate.lower()]

    if "other" in allowed_map:
        return allowed_map["other"]
    return allowed_categories[-1] if allowed_categories else "Other"


def _match_allowed_category(raw_text: str, allowed_categories: list[str]) -> str | None:
    cleaned = raw_text.strip().strip(".\"'` \n\r\t")
    if not cleaned:
        return None

    lower_cleaned = cleaned.lower()
    for cat in allowed_categories:
        if cat.lower() == lower_cleaned:
            return cat

    for cat in allowed_categories:
        if cat.lower() in lower_cleaned:
            return cat

    return None


async def suggest_expense_category(
    title: str,
    available_categories: list[str] | None = None,
) -> str:
    """Use Gemini AI (with TTL cache and keyword fallback) to categorize an expense title."""
    clean_title = title.strip()
    seen: set[str] = set()
    allowed_categories: list[str] = []

    for cat in list(available_categories or []) + list(DEFAULT_EXPENSE_CATEGORIES):
        trimmed = str(cat or "").strip()
        if not trimmed:
            continue
        lower = trimmed.lower()
        if lower not in seen:
            seen.add(lower)
            allowed_categories.append(trimmed)

    if not clean_title:
        return allowed_categories[0] if allowed_categories else "Food"

    cache_key = (
        "category_suggest",
        clean_title.lower(),
        tuple(c.lower() for c in allowed_categories),
    )
    hit, cached = _cache.get(cache_key)
    if hit:
        return cached

    prompt = (
        "Classify this expense title into exactly ONE category from the allowed list. "
        "Reply with ONLY the exact category name from the list and nothing else.\n"
        f"Allowed categories: {', '.join(allowed_categories)}\n"
        f"Expense title: {clean_title}"
    )

    chosen: str | None = None
    try:
        response, _ = await _generate_with_fallback(
            contents=[prompt],
            config=types.GenerateContentConfig(
                temperature=0,
                max_output_tokens=20,
            ),
        )
        if response and response.text:
            chosen = _match_allowed_category(response.text, allowed_categories)
    except Exception:
        chosen = None

    if not chosen:
        chosen = _fallback_category(clean_title, allowed_categories)

    _cache.set(cache_key, chosen)
    return chosen


def _clean_participants(participants: list[str]) -> list[str]:
    seen = set()
    cleaned = []
    for raw in participants or []:
        name = str(raw).strip()
        if not name:
            continue
        key = name.lower()
        if key not in seen:
            seen.add(key)
            cleaned.append(name)
    return cleaned


def _compute_equal_split(total_amount: float, participants: list[str]) -> tuple[float, list[dict]]:
    total_cents = round(float(total_amount) * 100)
    if total_cents <= 0:
        raise ValueError("Total amount must be greater than 0")
    if not participants:
        raise ValueError("At least one participant is required")

    headcount = len(participants) + 1
    base_cents, remainder = divmod(total_cents, headcount)
    your_cents = base_cents + (1 if remainder > 0 else 0)

    entries = []
    for idx, name in enumerate(participants):
        share_cents = base_cents + (1 if (idx + 1) < remainder else 0)
        entries.append({
            "name": name,
            "share": round(share_cents / 100.0, 2),
            "settled": False,
            "settled_at": None,
        })

    return round(your_cents / 100.0, 2), entries


def _serialize_split(doc: dict) -> dict:
    return {
        "id": str(doc["_id"]),
        "title": doc.get("title", ""),
        "total_amount": float(doc.get("total_amount", 0)),
        "your_share": float(doc.get("your_share", 0)),
        "category": doc.get("category", "Other"),
        "date": doc.get("date", ""),
        "participants": [
            {
                "name": p.get("name", ""),
                "share": float(p.get("share", 0)),
                "settled": bool(p.get("settled", False)),
                "settled_at": p.get("settled_at"),
            }
            for p in doc.get("participants", [])
        ],
        "settled": bool(doc.get("settled", False)),
        "settled_at": doc.get("settled_at"),
        "created_at": doc.get("created_at"),
        "added_to_expenses": bool(doc.get("added_to_expenses", False)),
    }


async def create_split_in_database(
    title: str,
    total_amount: float,
    category: str,
    participants: list[str],
    date: str = "",
    add_to_expenses: bool = False,
    user_id: str = "",
) -> dict:
    if not user_id:
        raise ValueError("Authenticated user is required")

    clean_title = (title or "").strip()
    if not clean_title:
        raise ValueError("Title is required")

    clean_category = (category or "").strip() or "Other"
    clean_names = _clean_participants(participants)
    your_share, participant_entries = _compute_equal_split(total_amount, clean_names)
    date_str = (date or "").strip() or datetime.now(timezone.utc).strftime("%Y-%m-%d")
    now_iso = datetime.now(timezone.utc).isoformat()

    doc = {
        "user_id": user_id,
        "title": clean_title,
        "total_amount": round(float(total_amount), 2),
        "your_share": your_share,
        "category": clean_category,
        "date": date_str,
        "participants": participant_entries,
        "settled": False,
        "settled_at": None,
        "created_at": now_iso,
        "added_to_expenses": bool(add_to_expenses),
    }

    def _insert():
        ensure_indexes()
        result = splits_collection.insert_one(doc)
        doc["_id"] = result.inserted_id
        if add_to_expenses:
            mcp_tools_module.add_expense(
                title=f"{clean_title} (Your Split)",
                amount=your_share,
                category=clean_category,
                date=date_str,
                user_id=user_id,
            )
        return _serialize_split(doc)

    created = await asyncio.to_thread(_insert)
    _cache.invalidate_namespaces("splits", user_id=user_id)
    if add_to_expenses:
        _invalidate_for_tool("add_expense", user_id=user_id)
    return created


async def get_splits_from_database(user_id: str = "") -> list[dict]:
    cache_key = ("splits", user_id, "all")
    hit, cached = _cache.get(cache_key)
    if hit:
        return cached

    def _query():
        ensure_indexes()
        cursor = splits_collection.find({"user_id": user_id}).sort([("date", -1), ("_id", -1)])
        return [_serialize_split(doc) for doc in cursor]

    splits = await asyncio.to_thread(_query)
    _cache.set(cache_key, splits)
    return splits


async def settle_split_in_database(
    split_id: str,
    participant_name: str = "",
    settle_all: bool = False,
    settled: bool = True,
    user_id: str = "",
) -> dict:
    try:
        oid = ObjectId(split_id)
    except InvalidId as exc:
        raise ValueError("Invalid split ID") from exc

    def _update():
        ensure_indexes()
        existing = splits_collection.find_one({"_id": oid, "user_id": user_id})
        if not existing:
            raise ValueError("Split expense not found")

        now_iso = datetime.now(timezone.utc).isoformat()
        target_name = (participant_name or "").strip().lower()
        updated_participants = []
        matched = False

        for entry in existing.get("participants", []):
            item = dict(entry)
            if settle_all or not target_name or item.get("name", "").strip().lower() == target_name:
                item["settled"] = bool(settled)
                item["settled_at"] = now_iso if settled else None
                matched = True
            updated_participants.append(item)

        if not settle_all and target_name and not matched:
            raise ValueError(f"Participant '{participant_name}' not found in this split")

        all_settled = bool(updated_participants) and all(bool(p.get("settled")) for p in updated_participants)
        split_settled_at = now_iso if all_settled else None

        splits_collection.update_one(
            {"_id": oid, "user_id": user_id},
            {
                "$set": {
                    "participants": updated_participants,
                    "settled": all_settled,
                    "settled_at": split_settled_at,
                }
            },
        )
        existing["participants"] = updated_participants
        existing["settled"] = all_settled
        existing["settled_at"] = split_settled_at
        return _serialize_split(existing)

    updated = await asyncio.to_thread(_update)
    _cache.invalidate_namespaces("splits", user_id=user_id)
    return updated


async def delete_split_in_database(split_id: str, user_id: str = "") -> bool:
    try:
        oid = ObjectId(split_id)
    except InvalidId as exc:
        raise ValueError("Invalid split ID") from exc

    def _delete():
        ensure_indexes()
        result = splits_collection.delete_one({"_id": oid, "user_id": user_id})
        if result.deleted_count == 0:
            raise ValueError("Split expense not found")
        return True

    deleted = await asyncio.to_thread(_delete)
    _cache.invalidate_namespaces("splits", user_id=user_id)
    return deleted


_CSV_TITLE_HEADERS = {"title", "description", "merchant", "name", "item", "memo", "narration", "expense"}
_CSV_AMOUNT_HEADERS = {"amount", "cost", "price", "value", "debit", "total", "spent"}
_CSV_CATEGORY_HEADERS = {"category", "type", "tag", "group"}
_CSV_PAYMENT_HEADERS = {"payment method", "payment", "wallet", "account", "mode", "method", "card"}
_CSV_DATE_HEADERS = {"date", "transaction date", "tx date", "posted date", "expense date"}
_MAX_CSV_ROWS = 500


def _normalize_header(name: str) -> str:
    return re.sub(r"[\s_-]+", " ", (name or "").strip().lower())


def _find_csv_column(headers: list[str], candidates: set[str]) -> str | None:
    for header in headers:
        if _normalize_header(header) in candidates:
            return header
    for header in headers:
        norm = _normalize_header(header)
        if any(candidate in norm for candidate in candidates):
            return header
    return None


def _parse_csv_amount(raw: Any) -> float:
    text = str(raw or "").strip()
    if not text:
        raise ValueError("Amount is missing")
    cleaned = re.sub(r"[^\d.\-]", "", text.replace(",", ""))
    if not cleaned:
        raise ValueError(f"Invalid amount '{text}'")
    value = round(float(cleaned), 2)
    if value <= 0:
        raise ValueError("Amount must be greater than 0")
    return value


def _parse_csv_date(raw: Any) -> str:
    text = str(raw or "").strip()
    if not text:
        return datetime.now(timezone.utc).strftime("%Y-%m-%d")

    date_part = text[:10] if re.match(r"^\d{4}[-/]\d{2}[-/]\d{2}[T\s]", text) else text
    for fmt in ("%Y-%m-%d", "%Y/%m/%d", "%d/%m/%Y", "%m/%d/%Y", "%d-%m-%Y", "%m-%d-%Y"):
        try:
            return datetime.strptime(date_part, fmt).strftime("%Y-%m-%d")
        except ValueError:
            continue

    raise ValueError(f"Invalid date '{text}' (expected YYYY-MM-DD)")


def _sanitize_csv_cell(value: Any) -> str:
    text = "" if value is None else str(value)
    if text and text[0] in ("=", "+", "-", "@", "\t", "\r"):
        return f"'{text}"
    return text


async def parse_expenses_csv(
    csv_content: str,
    auto_categorize: bool = True,
    available_categories: list[str] | None = None,
) -> tuple[list[dict], list[dict]]:
    text = (csv_content or "").lstrip("\ufeff").strip()
    if not text:
        raise ValueError("CSV content is empty")

    reader = csv.DictReader(io.StringIO(text))
    if not reader.fieldnames:
        raise ValueError("CSV header row is missing")

    headers = [h for h in reader.fieldnames if h is not None]
    title_col = _find_csv_column(headers, _CSV_TITLE_HEADERS)
    amount_col = _find_csv_column(headers, _CSV_AMOUNT_HEADERS)
    category_col = _find_csv_column(headers, _CSV_CATEGORY_HEADERS)
    payment_col = _find_csv_column(headers, _CSV_PAYMENT_HEADERS)
    date_col = _find_csv_column(headers, _CSV_DATE_HEADERS)

    if not title_col or not amount_col:
        raise ValueError(
            "CSV must contain Title/Description and Amount columns"
        )

    parsed_rows: list[dict] = []
    skipped_rows: list[dict] = []

    for row_num, raw_row in enumerate(reader, start=2):
        if len(parsed_rows) + len(skipped_rows) >= _MAX_CSV_ROWS:
            skipped_rows.append({
                "row": row_num,
                "reason": f"Row limit of {_MAX_CSV_ROWS} exceeded; remaining rows skipped",
            })
            break

        if not any(str(v or "").strip() for v in raw_row.values()):
            continue

        title_val = str(raw_row.get(title_col) or "").strip()
        if not title_val:
            skipped_rows.append({"row": row_num, "reason": "Missing title"})
            continue

        try:
            amount_val = _parse_csv_amount(raw_row.get(amount_col))
            date_val = _parse_csv_date(raw_row.get(date_col) if date_col else "")
        except ValueError as exc:
            skipped_rows.append({"row": row_num, "reason": str(exc)})
            continue

        category_val = str(raw_row.get(category_col) or "").strip() if category_col else ""
        payment_val = (
            str(raw_row.get(payment_col) or "").strip() if payment_col else ""
        ) or "Cash"
        parsed_rows.append({
            "row": row_num,
            "title": title_val,
            "amount": amount_val,
            "category": category_val,
            "payment_method": payment_val,
            "date": date_val,
            "ai_categorized": False,
        })

    if not parsed_rows and not skipped_rows:
        raise ValueError("No expense rows found in CSV")

    needs_cat = [r for r in parsed_rows if not r["category"]]
    if needs_cat:
        allowed = list(available_categories or DEFAULT_EXPENSE_CATEGORIES)
        if auto_categorize:
            semaphore = asyncio.Semaphore(5)

            async def _classify(unique_title: str) -> tuple[str, str]:
                async with semaphore:
                    chosen = await suggest_expense_category(
                        title=unique_title,
                        available_categories=allowed,
                    )
                    return unique_title.lower(), chosen

            unique_titles = list({r["title"].lower(): r["title"] for r in needs_cat}.values())
            results = await asyncio.gather(*[_classify(t) for t in unique_titles])
            cat_map = dict(results)

            for r in needs_cat:
                r["category"] = cat_map.get(r["title"].lower(), "Other")
                r["ai_categorized"] = True
        else:
            for r in needs_cat:
                r["category"] = "Other"

    return parsed_rows, skipped_rows


async def import_expenses_to_database(
    rows: list[dict],
    user_id: str = "",
) -> dict:
    if not user_id:
        raise ValueError("Authenticated user is required")
    if not rows:
        raise ValueError("No valid expense rows to import")

    now = datetime.now()
    docs = []
    skipped = []

    for idx, item in enumerate(rows[:_MAX_CSV_ROWS], start=1):
        title_val = str(item.get("title") or "").strip()
        category_val = str(item.get("category") or "").strip() or "Other"
        payment_val = str(item.get("payment_method") or "").strip() or "Cash"
        if not title_val:
            skipped.append({"row": item.get("row", idx), "reason": "Missing title"})
            continue
        try:
            amount_val = _parse_csv_amount(item.get("amount"))
            date_val = _parse_csv_date(item.get("date"))
        except ValueError as exc:
            skipped.append({"row": item.get("row", idx), "reason": str(exc)})
            continue

        docs.append({
            "title": title_val,
            "amount": amount_val,
            "category": category_val,
            "payment_method": payment_val,
            "date": date_val,
            "created_at": now,
            "user_id": user_id,
        })

    if not docs:
        raise ValueError("No valid expense rows to import")

    def _bulk_insert():
        ensure_indexes()
        result = expenses_collection.insert_many(docs)
        return len(result.inserted_ids)

    imported_count = await asyncio.to_thread(_bulk_insert)
    _invalidate_for_tool("add_expense", user_id=user_id)

    return {
        "imported_count": imported_count,
        "skipped_count": len(skipped),
        "skipped": skipped,
    }


async def export_expenses_csv_from_database(
    user_id: str = "",
    category: str = "",
    start_date: str = "",
    end_date: str = "",
) -> str:
    if not user_id:
        raise ValueError("Authenticated user is required")

    filters: dict[str, Any] = {"user_id": user_id}
    if category.strip():
        filters["category"] = {
            "$regex": f"^{re.escape(category.strip())}$",
            "$options": "i",
        }
    if start_date.strip() or end_date.strip():
        date_filter: dict[str, str] = {}
        if start_date.strip():
            date_filter["$gte"] = _parse_csv_date(start_date)
        if end_date.strip():
            date_filter["$lte"] = _parse_csv_date(end_date)
        filters["date"] = date_filter

    def _fetch_and_format():
        ensure_indexes()
        cursor = expenses_collection.find(
            filters,
            {"title": 1, "amount": 1, "category": 1, "payment_method": 1, "date": 1},
        ).sort([("date", -1), ("_id", -1)])

        buf = io.StringIO()
        writer = csv.writer(buf)
        writer.writerow(["title", "amount", "category", "payment_method", "date"])
        for doc in cursor:
            writer.writerow([
                _sanitize_csv_cell(doc.get("title", "")),
                f"{float(doc.get('amount', 0)):.2f}",
                _sanitize_csv_cell(doc.get("category", "")),
                _sanitize_csv_cell(doc.get("payment_method") or "Cash"),
                doc.get("date", ""),
            ])
        return buf.getvalue()

    return await asyncio.to_thread(_fetch_and_format)


def _compute_behavioral_analytics(
    user_id: str,
    year: int,
    month: int = 0,
) -> dict:
    """Aggregate year calendar heatmap, weekday patterns, streaks, and top merchants."""
    ensure_indexes()
    if year < 2000 or year > 2100:
        raise ValueError("Year must be between 2000 and 2100")
    if month < 0 or month > 12:
        raise ValueError("Month must be between 0 and 12")

    year_start = f"{year}-01-01"
    year_end = f"{year}-12-31"
    year_docs = list(
        expenses_collection.find(
            {
                "user_id": user_id,
                "date": {"$gte": year_start, "$lte": year_end},
            },
            {"title": 1, "amount": 1, "category": 1, "payment_method": 1, "date": 1},
        )
    )

    daily_year: dict[str, dict[str, Any]] = {}
    for doc in year_docs:
        d = str(doc.get("date") or "")[:10]
        if not d:
            continue
        amt = float(doc.get("amount") or 0)
        bucket = daily_year.setdefault(d, {"amount": 0.0, "count": 0})
        bucket["amount"] += amt
        bucket["count"] += 1

    non_zero_amounts = sorted(
        v["amount"] for v in daily_year.values() if v["amount"] > 0
    )

    def _level_for(amount: float) -> int:
        if amount <= 0 or not non_zero_amounts:
            return 0
        max_amt = non_zero_amounts[-1]
        ratio = amount / max_amt if max_amt > 0 else 0
        if ratio <= 0.25:
            return 1
        if ratio <= 0.50:
            return 2
        if ratio <= 0.75:
            return 3
        return 4

    daily_heatmap = [
        {
            "date": date_str,
            "amount": round(info["amount"], 2),
            "count": info["count"],
            "level": _level_for(info["amount"]),
        }
        for date_str, info in sorted(daily_year.items())
    ]

    month_prefix = f"{year}-{month:02d}-" if month > 0 else ""
    period_docs = (
        [doc for doc in year_docs if str(doc.get("date") or "").startswith(month_prefix)]
        if month > 0
        else year_docs
    )

    if month > 0:
        first_day = datetime(year, month, 1, tzinfo=timezone.utc).date()
        next_month = (
            datetime(year + 1, 1, 1, tzinfo=timezone.utc).date()
            if month == 12
            else datetime(year, month + 1, 1, tzinfo=timezone.utc).date()
        )
        period_end = next_month - timedelta(days=1)
    else:
        first_day = datetime(year, 1, 1, tzinfo=timezone.utc).date()
        period_end = datetime(year, 12, 31, tzinfo=timezone.utc).date()

    today_utc = datetime.now(timezone.utc).date()
    effective_end = min(period_end, today_utc) if first_day <= today_utc else period_end

    longest_streak = 0
    current_streak = 0
    active_days = 0
    zero_days = 0
    cursor_day = first_day
    while cursor_day <= effective_end:
        key = cursor_day.strftime("%Y-%m-%d")
        if daily_year.get(key, {}).get("amount", 0) > 0:
            active_days += 1
            current_streak = 0
        else:
            zero_days += 1
            current_streak += 1
            if current_streak > longest_streak:
                longest_streak = current_streak
        cursor_day += timedelta(days=1)

    period_daily = (
        [item for item in daily_heatmap if item["date"].startswith(month_prefix)]
        if month > 0
        else daily_heatmap
    )
    peak_day = (
        max(period_daily, key=lambda item: item["amount"])
        if period_daily
        else None
    )

    weekday_names = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"]
    weekday_totals = [{"day": name, "amount": 0.0, "count": 0} for name in weekday_names]
    merchant_map: dict[str, dict[str, Any]] = {}

    for doc in period_docs:
        d = str(doc.get("date") or "")[:10]
        amt = float(doc.get("amount") or 0)
        cat = str(doc.get("category") or "Other").strip() or "Other"
        wallet = str(doc.get("payment_method") or "Cash").strip() or "Cash"
        title = str(doc.get("title") or "").strip()

        try:
            wd_idx = datetime.strptime(d, "%Y-%m-%d").weekday()
            weekday_totals[wd_idx]["amount"] += amt
            weekday_totals[wd_idx]["count"] += 1
        except ValueError:
            pass

        if title:
            key = title.lower()
            entry = merchant_map.get(key)
            if not entry:
                entry = {
                    "name": title,
                    "total_amount": 0.0,
                    "count": 0,
                    "categories": {},
                    "wallets": {},
                    "last_date": d,
                }
                merchant_map[key] = entry
            entry["total_amount"] += amt
            entry["count"] += 1
            entry["categories"][cat] = entry["categories"].get(cat, 0) + 1
            entry["wallets"][wallet] = entry["wallets"].get(wallet, 0) + 1
            if d > entry["last_date"]:
                entry["last_date"] = d

    weekday_breakdown = [
        {
            "day": item["day"],
            "amount": round(item["amount"], 2),
            "count": item["count"],
            "is_weekend": item["day"] in ("Sat", "Sun"),
        }
        for item in weekday_totals
    ]

    total_period_spend = sum(item["amount"] for item in weekday_breakdown)
    weekend_spend = sum(
        item["amount"] for item in weekday_breakdown if item["is_weekend"]
    )
    weekend_share_pct = (
        round((weekend_spend / total_period_spend) * 100, 1)
        if total_period_spend > 0
        else 0.0
    )
    top_weekday_item = (
        max(weekday_breakdown, key=lambda item: item["amount"])
        if total_period_spend > 0
        else None
    )

    top_merchants = []
    for entry in merchant_map.values():
        count = entry["count"]
        total_amt = round(entry["total_amount"], 2)
        top_cat = max(entry["categories"].items(), key=lambda kv: kv[1])[0]
        top_wallet = max(entry["wallets"].items(), key=lambda kv: kv[1])[0]
        top_merchants.append({
            "name": entry["name"],
            "total_amount": total_amt,
            "count": count,
            "avg_amount": round(total_amt / count, 2) if count > 0 else 0.0,
            "top_category": top_cat,
            "top_wallet": top_wallet,
            "last_date": entry["last_date"],
        })

    top_merchants.sort(key=lambda m: (-m["total_amount"], -m["count"], m["name"].lower()))

    return {
        "year": year,
        "month": month,
        "daily_heatmap": daily_heatmap,
        "weekday_breakdown": weekday_breakdown,
        "top_merchants": top_merchants[:10],
        "highlights": {
            "total_spend": round(total_period_spend, 2),
            "active_days": active_days,
            "zero_days": zero_days,
            "longest_no_spend_streak": longest_streak,
            "peak_day": peak_day,
            "weekend_share_pct": weekend_share_pct,
            "top_weekday": top_weekday_item["day"] if top_weekday_item else None,
        },
    }


async def get_behavioral_analytics_from_database(
    year: int = 0,
    month: int = 0,
    user_id: str = "",
) -> dict:
    if not user_id:
        raise ValueError("Authenticated user is required")

    target_year = year or datetime.now(timezone.utc).year
    cache_key = ("spending", user_id, "analytics", target_year, month)
    hit, cached = _cache.get(cache_key)
    if hit:
        return cached

    data = await asyncio.to_thread(
        _compute_behavioral_analytics,
        user_id,
        target_year,
        month,
    )
    _cache.set(cache_key, data)
    return data


def _sync_clear_stale_budget_alerts(
    user_id: str,
    category: str,
    year: int,
    month: int,
) -> None:
    """Remove alert records for thresholds no longer exceeded after a budget change."""
    if not (user_id and category):
        return
    ensure_indexes()
    period = f"{year}-{month:02d}"
    clean_cat = category.strip()
    budget_doc = budgets_collection.find_one({
        "user_id": user_id,
        "period": period,
        "category": {"$regex": f"^{re.escape(clean_cat)}$", "$options": "i"},
    })
    if not budget_doc or float(budget_doc.get("amount") or 0) <= 0:
        return

    budget_amt = float(budget_doc["amount"])
    agg = list(expenses_collection.aggregate([
        {
            "$match": {
                "user_id": user_id,
                "date": {"$regex": f"^{re.escape(period)}-"},
                "category": {"$regex": f"^{re.escape(clean_cat)}$", "$options": "i"},
            }
        },
        {"$group": {"_id": None, "total": {"$sum": "$amount"}}},
    ]))
    spent = float(agg[0]["total"]) if agg else 0.0
    pct = (spent / budget_amt) * 100.0 if budget_amt > 0 else 0.0

    thresholds_to_clear = []
    if pct < 100.0:
        thresholds_to_clear.append(100)
    if pct < 80.0:
        thresholds_to_clear.append(80)

    if thresholds_to_clear:
        budget_alerts_collection.delete_many({
            "user_id": user_id,
            "period": period,
            "category_key": clean_cat.lower(),
            "threshold": {"$in": thresholds_to_clear},
        })


def _sync_check_and_send_budget_alert(
    user_id: str,
    category: str = "",
    date_str: str = "",
    expense_id: str = "",
) -> dict | None:
    if not user_id:
        return None
    ensure_indexes()

    clean_cat = (category or "").strip()
    clean_date = (date_str or "").strip()

    if (not clean_cat or not clean_date) and expense_id:
        try:
            oid = ObjectId(expense_id)
            exp_doc = expenses_collection.find_one(
                {"_id": oid, "user_id": user_id},
                {"category": 1, "date": 1},
            )
            if exp_doc:
                clean_cat = clean_cat or str(exp_doc.get("category") or "").strip()
                clean_date = clean_date or str(exp_doc.get("date") or "").strip()
        except (InvalidId, TypeError):
            pass

    if not clean_cat:
        return None

    effective_date = clean_date or datetime.now(timezone.utc).strftime("%Y-%m-%d")
    period = effective_date[:7]
    if not re.fullmatch(r"\d{4}-\d{2}", period):
        return None

    try:
        user_oid = ObjectId(user_id)
    except (InvalidId, TypeError):
        return None

    user = users_collection.find_one(
        {"_id": user_oid},
        {"email": 1, "name": 1, "currency": 1, "email_alerts": 1},
    )
    if not user or not user.get("email") or not bool(user.get("email_alerts", True)):
        return None

    budget_doc = budgets_collection.find_one({
        "user_id": user_id,
        "period": period,
        "category": {"$regex": f"^{re.escape(clean_cat)}$", "$options": "i"},
    })
    if not budget_doc:
        return None

    budget_amt = float(budget_doc.get("amount") or 0)
    if budget_amt <= 0:
        return None

    display_cat = str(budget_doc.get("category") or clean_cat)
    agg = list(expenses_collection.aggregate([
        {
            "$match": {
                "user_id": user_id,
                "date": {"$regex": f"^{re.escape(period)}-"},
                "category": {"$regex": f"^{re.escape(clean_cat)}$", "$options": "i"},
            }
        },
        {"$group": {"_id": None, "total": {"$sum": "$amount"}}},
    ]))
    spent = float(agg[0]["total"]) if agg else 0.0
    pct = (spent / budget_amt) * 100.0

    if pct >= 100.0:
        highest_threshold = 100
        thresholds_to_record = [80, 100]
    elif pct >= 80.0:
        highest_threshold = 80
        thresholds_to_record = [80]
    else:
        return None

    category_key = clean_cat.lower()
    already_sent = budget_alerts_collection.find_one({
        "user_id": user_id,
        "period": period,
        "category_key": category_key,
        "threshold": highest_threshold,
    })
    if already_sent:
        return None

    currency = str(user.get("currency") or "INR")
    subject, plain_text, html_body = build_budget_alert_email(
        user_name=user.get("name", "there"),
        category=display_cat,
        period=period,
        spent=spent,
        budget=budget_amt,
        pct=pct,
        threshold=highest_threshold,
        currency=currency,
    )
    send_email(user["email"], subject, plain_text, html_body)

    now = datetime.now(timezone.utc)
    for thresh in thresholds_to_record:
        try:
            budget_alerts_collection.update_one(
                {
                    "user_id": user_id,
                    "period": period,
                    "category_key": category_key,
                    "threshold": thresh,
                },
                {
                    "$setOnInsert": {
                        "user_id": user_id,
                        "period": period,
                        "category_key": category_key,
                        "category": display_cat,
                        "threshold": thresh,
                        "spent": round(spent, 2),
                        "budget": round(budget_amt, 2),
                        "pct": round(pct, 1),
                        "sent_at": now,
                    }
                },
                upsert=True,
            )
        except DuplicateKeyError:
            pass

    return {
        "category": display_cat,
        "period": period,
        "threshold": highest_threshold,
        "pct": round(pct, 1),
    }


def trigger_budget_alert_background(
    user_id: str,
    category: str = "",
    date_str: str = "",
    expense_id: str = "",
) -> None:
    """Best-effort sync wrapper for FastAPI BackgroundTasks (never raises)."""
    try:
        _sync_check_and_send_budget_alert(
            user_id=user_id,
            category=category,
            date_str=date_str,
            expense_id=expense_id,
        )
    except Exception as exc:
        print(f"[Budget Alert] Skipped/failed for {user_id}: {exc}")


def trigger_bulk_budget_alerts_background(
    user_id: str,
    pairs: list[tuple[str, str]],
) -> None:
    """Check unique (category, period) pairs after CSV import without raising."""
    seen: set[tuple[str, str]] = set()
    for category, date_str in pairs:
        clean_cat = (category or "").strip()
        period = (date_str or "")[:7]
        if not clean_cat or not period:
            continue
        key = (clean_cat.lower(), period)
        if key in seen:
            continue
        seen.add(key)
        trigger_budget_alert_background(
            user_id=user_id,
            category=clean_cat,
            date_str=f"{period}-01",
        )


def _sync_send_monthly_digest(user_id: str, year: int, month: int) -> dict:
    if year < 2000 or year > 2100 or month < 1 or month > 12:
        raise ValueError("Invalid year or month for digest.")

    ensure_indexes()
    try:
        user_oid = ObjectId(user_id)
    except (InvalidId, TypeError) as exc:
        raise ValueError("Invalid user ID.") from exc

    user = users_collection.find_one(
        {"_id": user_oid},
        {"email": 1, "name": 1, "currency": 1},
    )
    if not user or not user.get("email"):
        raise ValueError("User email address not found.")

    period = f"{year}-{month:02d}"
    month_label = datetime(year, month, 1).strftime("%B %Y")

    month_expenses = list(
        expenses_collection.find(
            {
                "user_id": user_id,
                "date": {"$regex": f"^{re.escape(period)}-"},
            },
            {"title": 1, "amount": 1, "category": 1, "payment_method": 1},
        )
    )
    month_budgets = list(
        budgets_collection.find(
            {"user_id": user_id, "period": period},
            {"amount": 1},
        )
    )

    total_spend = sum(float(e.get("amount") or 0) for e in month_expenses)
    monthly_budget = sum(float(b.get("amount") or 0) for b in month_budgets)

    cat_map: dict[str, dict[str, Any]] = {}
    wallet_map: dict[str, dict[str, Any]] = {}
    merchant_map: dict[str, dict[str, Any]] = {}

    for doc in month_expenses:
        amt = float(doc.get("amount") or 0)
        cat = str(doc.get("category") or "Other").strip() or "Other"
        wallet = str(doc.get("payment_method") or "Cash").strip() or "Cash"
        title = str(doc.get("title") or "").strip()

        c_entry = cat_map.setdefault(cat.lower(), {"name": cat, "amount": 0.0, "count": 0})
        c_entry["amount"] += amt
        c_entry["count"] += 1

        w_entry = wallet_map.setdefault(wallet.lower(), {"name": wallet, "amount": 0.0, "count": 0})
        w_entry["amount"] += amt
        w_entry["count"] += 1

        if title:
            m_entry = merchant_map.setdefault(
                title.lower(), {"name": title, "total_amount": 0.0, "count": 0}
            )
            m_entry["total_amount"] += amt
            m_entry["count"] += 1

    categories = sorted(cat_map.values(), key=lambda x: -x["amount"])
    wallets = sorted(wallet_map.values(), key=lambda x: -x["amount"])
    merchants = sorted(merchant_map.values(), key=lambda x: (-x["total_amount"], -x["count"]))

    currency = str(user.get("currency") or "INR")
    subject, plain_text, html_body = build_monthly_digest_email(
        user_name=user.get("name", "there"),
        month_label=month_label,
        total_spend=total_spend,
        monthly_budget=monthly_budget,
        tx_count=len(month_expenses),
        categories=categories,
        wallets=wallets,
        merchants=merchants,
        currency=currency,
    )

    send_email(user["email"], subject, plain_text, html_body)

    return {
        "recipient": user["email"],
        "period": period,
        "month_label": month_label,
        "total_spend": round(total_spend, 2),
        "tx_count": len(month_expenses),
    }


async def send_monthly_spending_digest(
    user_id: str,
    year: int,
    month: int,
) -> dict:
    if not user_id:
        raise ValueError("Authenticated user is required")
    return await asyncio.to_thread(_sync_send_monthly_digest, user_id, year, month)
