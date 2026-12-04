
import asyncio
from contextlib import asynccontextmanager
import time
from typing import Literal

from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.middleware.gzip import GZipMiddleware
from pydantic import BaseModel

from database import client as mongo_client, warm_up_database
from mcp_service import (
    ask_expense_assistant,
    add_expense_to_database,
    get_expenses_from_database,
    delete_expense_from_database,
    update_expense_in_database,
    set_budget_in_database,
    update_budget_in_database,
    get_budgets_from_database,
    get_category_spending_from_database,
    check_budget_status_from_database,
    suggest_expense_category,
    warm_up_mcp,
    close_mcp,
    close_gemini,
)


async def _startup_warmup() -> None:
    try:
        await asyncio.gather(
            asyncio.to_thread(warm_up_database),
            warm_up_mcp(),
            return_exceptions=True,
        )
    except Exception:
        pass


@asynccontextmanager
async def lifespan(app: FastAPI):
    warmup_task = asyncio.create_task(_startup_warmup())

    try:
        yield
    finally:
        if not warmup_task.done():
            warmup_task.cancel()
            try:
                await warmup_task
            except asyncio.CancelledError:
                pass
        await close_mcp()
        await close_gemini()
        await asyncio.to_thread(mongo_client.close)


app = FastAPI(title="AI Expense Tracker API", lifespan=lifespan)

app.add_middleware(GZipMiddleware, minimum_size=500)
app.add_middleware(
    CORSMiddleware,
    allow_origins=[
        "http://localhost:3000",
        "http://127.0.0.1:3000",
    ],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
    expose_headers=["X-Process-Time-Ms"],
)


@app.middleware("http")
async def add_process_time_header(request: Request, call_next):
    start = time.perf_counter()
    response = await call_next(request)
    elapsed_ms = (time.perf_counter() - start) * 1000
    response.headers["X-Process-Time-Ms"] = f"{elapsed_ms:.2f}"
    return response


class ChatMessage(BaseModel):
    role: Literal["user", "assistant"]
    text: str


class QuestionRequest(BaseModel):
    question: str
    history: list[ChatMessage] = []


@app.get("/")
def home():
    return {
        "message": "AI Expense Tracker API is running"
    }


@app.post("/ask")
async def ask(request: QuestionRequest):
    try:
        answer = await ask_expense_assistant(
            request.question,
            history=request.history,
        )
        return {
            "question": request.question,
            "answer": answer,
        }
    except Exception as exc:
        return {
            "question": request.question,
            "answer": (
                "The Gemini AI service is temporarily experiencing high demand. "
                "Please try again in a moment."
                if "503" in str(exc) or "UNAVAILABLE" in str(exc)
                else f"Unable to process your question right now: {exc}"
            ),
        }

class CategorySuggestRequest(BaseModel):
    title: str
    categories: list[str] = []


@app.post("/expenses/suggest-category")
async def suggest_category(request: CategorySuggestRequest):
    try:
        suggested = await suggest_expense_category(
            title=request.title,
            available_categories=request.categories,
        )
        return {
            "success": True,
            "category": suggested,
        }
    except Exception as e:
        return {
            "success": False,
            "message": str(e),
        }


@app.post("/expenses")
async def create_expense(request: dict):

    try:
        result = await add_expense_to_database(
            title=request.get("title"),
            amount=float(request.get("amount")),
            category=request.get("category"),
            date=request.get("date", ""),
        )

        return {
            "success": True,
            "message": result
        }

    except Exception as e:
        return {
            "success": False,
            "message": str(e)
        }

@app.get("/expenses")
async def fetch_expenses():

    try:
        result = await get_expenses_from_database()

        return {
            "success": True,
            "expenses": result
        }

    except Exception as e:
        return {
            "success": False,
            "message": str(e)
        }


@app.delete("/expenses/{expense_id}")
async def remove_expense(expense_id: str):

    try:
        result = await delete_expense_from_database(expense_id)

        return {
            "success": True,
            "message": result
        }

    except Exception as e:
        return {
            "success": False,
            "message": str(e)
        }


class UpdateExpenseRequest(BaseModel):
    amount: float = 0
    category: str = ""


@app.put("/expenses/{expense_id}")
async def update_expense(
    expense_id: str,
    request: UpdateExpenseRequest
):
    try:
        result = await update_expense_in_database(
            expense_id=expense_id,
            amount=request.amount,
            category=request.category
        )

        return {
            "success": True,
            "message": result
        }

    except Exception as e:
        return {
            "success": False,
            "message": str(e)
        }


class BudgetRequest(BaseModel):
    category: str
    amount: float
    year: int
    month: int


class UpdateBudgetRequest(BaseModel):
    original_category: str
    category: str
    amount: float
    year: int
    month: int


@app.post("/budgets")
async def create_budget(request: BudgetRequest):
    try:
        result = await set_budget_in_database(
            category=request.category,
            amount=request.amount,
            year=request.year,
            month=request.month
        )

        return {
            "success": True,
            "message": result
        }

    except Exception as e:
        return {
            "success": False,
            "message": str(e)
        }


@app.put("/budgets")
async def update_budget(request: UpdateBudgetRequest):
    try:
        result = await update_budget_in_database(
            original_category=request.original_category,
            category=request.category,
            amount=request.amount,
            year=request.year,
            month=request.month,
        )

        return {
            "success": True,
            "message": result,
        }

    except Exception as e:
        return {
            "success": False,
            "message": str(e),
        }


@app.get("/budgets")
async def get_budgets(year: int = 0, month: int = 0):
    try:
        result = await get_budgets_from_database(
            year=year,
            month=month
        )

        return {
            "success": True,
            "budgets": result
        }

    except Exception as e:
        return {
            "success": False,
            "message": str(e)
        }


@app.get("/expenses/category-spending")
async def get_category_spending(
    start_date: str,
    end_date: str
):
    try:
        result = await get_category_spending_from_database(
            start_date=start_date,
            end_date=end_date
        )

        return {
            "success": True,
            "spending": result
        }

    except Exception as e:
        return {
            "success": False,
            "message": str(e)
        }



@app.get("/budgets/status")
async def check_budget_status(
    category: str,
    year: int,
    month: int
):
    try:
        result = await check_budget_status_from_database(
            category=category,
            year=year,
            month=month
        )

        return {
            "success": True,
            "status": result
        }

    except Exception as e:
        return {
            "success": False,
            "message": str(e)
        }
