
import asyncio
from contextlib import asynccontextmanager
import time
from typing import Literal

from fastapi import BackgroundTasks, Depends, FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.middleware.gzip import GZipMiddleware
from fastapi.responses import JSONResponse, Response
from pydantic import BaseModel

from auth import (
    authenticate_user,
    change_user_password,
    get_current_user,
    get_user_profile_summary,
    register_user,
    request_password_reset,
    reset_password_with_otp,
    update_user_profile,
)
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
    get_behavioral_analytics_from_database,
    check_budget_status_from_database,
    suggest_expense_category,
    create_split_in_database,
    get_splits_from_database,
    settle_split_in_database,
    delete_split_in_database,
    parse_expenses_csv,
    import_expenses_to_database,
    export_expenses_csv_from_database,
    trigger_budget_alert_background,
    trigger_bulk_budget_alerts_background,
    send_monthly_spending_digest,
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


class RegisterRequest(BaseModel):
    name: str
    email: str
    password: str


class LoginRequest(BaseModel):
    email: str
    password: str


class UpdateProfileRequest(BaseModel):
    name: str
    currency: str | None = None
    email_alerts: bool | None = None


class ChangePasswordRequest(BaseModel):
    current_password: str
    new_password: str


class ForgotPasswordRequest(BaseModel):
    email: str


class ResetPasswordRequest(BaseModel):
    email: str
    otp: str
    new_password: str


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


@app.post("/auth/register")
async def register(request: RegisterRequest):
    try:
        result = await asyncio.to_thread(
            register_user,
            request.name,
            request.email,
            request.password,
        )
        return {
            "success": True,
            **result,
        }
    except ValueError as e:
        return JSONResponse(
            status_code=400,
            content={"success": False, "message": str(e)},
        )


@app.post("/auth/login")
async def login(request: LoginRequest):
    try:
        result = await asyncio.to_thread(
            authenticate_user,
            request.email,
            request.password,
        )
        return {
            "success": True,
            **result,
        }
    except ValueError as e:
        return JSONResponse(
            status_code=401,
            content={"success": False, "message": str(e)},
        )


@app.get("/auth/me")
async def get_me(current_user: dict = Depends(get_current_user)):
    return {
        "success": True,
        "user": current_user,
    }


@app.get("/auth/profile")
async def get_profile(current_user: dict = Depends(get_current_user)):
    try:
        summary = await asyncio.to_thread(
            get_user_profile_summary,
            current_user["id"],
        )
        return {
            "success": True,
            **summary,
        }
    except ValueError as e:
        return JSONResponse(
            status_code=400,
            content={"success": False, "message": str(e)},
        )


@app.put("/auth/profile")
async def update_profile(
    request: UpdateProfileRequest,
    current_user: dict = Depends(get_current_user),
):
    try:
        result = await asyncio.to_thread(
            update_user_profile,
            current_user["id"],
            request.name,
            request.currency,
            request.email_alerts,
        )
        return {
            "success": True,
            "message": "Profile updated successfully.",
            **result,
        }
    except ValueError as e:
        return JSONResponse(
            status_code=400,
            content={"success": False, "message": str(e)},
        )


@app.put("/auth/password")
async def change_password(
    request: ChangePasswordRequest,
    current_user: dict = Depends(get_current_user),
):
    try:
        await asyncio.to_thread(
            change_user_password,
            current_user["id"],
            request.current_password,
            request.new_password,
        )
        return {
            "success": True,
            "message": "Password changed successfully.",
        }
    except ValueError as e:
        return JSONResponse(
            status_code=400,
            content={"success": False, "message": str(e)},
        )


@app.post("/auth/forgot-password")
async def forgot_password(request: ForgotPasswordRequest):
    try:
        result = await asyncio.to_thread(request_password_reset, request.email)
        return {
            "success": True,
            "email_sent": result["email_sent"],
            "message": "If an account exists for that email, a 6-digit OTP has been sent to your registered email address.",
        }
    except ValueError as e:
        return JSONResponse(
            status_code=400,
            content={"success": False, "message": str(e)},
        )
    except RuntimeError as e:
        return JSONResponse(
            status_code=503,
            content={"success": False, "message": str(e)},
        )


@app.post("/auth/reset-password")
async def reset_password(request: ResetPasswordRequest):
    try:
        await asyncio.to_thread(
            reset_password_with_otp,
            request.email,
            request.otp,
            request.new_password,
        )
        return {
            "success": True,
            "message": "Password reset successfully. You can now sign in with your new password.",
        }
    except ValueError as e:
        return JSONResponse(
            status_code=400,
            content={"success": False, "message": str(e)},
        )


@app.post("/ask")
async def ask(
    request: QuestionRequest,
    current_user: dict = Depends(get_current_user),
):
    try:
        answer = await ask_expense_assistant(
            request.question,
            history=request.history,
            user_id=current_user["id"],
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
async def suggest_category(
    request: CategorySuggestRequest,
    current_user: dict = Depends(get_current_user),
):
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
async def create_expense(
    request: dict,
    background_tasks: BackgroundTasks,
    current_user: dict = Depends(get_current_user),
):

    try:
        expense_category = request.get("category")
        expense_date = request.get("date", "")
        result = await add_expense_to_database(
            title=request.get("title"),
            amount=float(request.get("amount")),
            category=expense_category,
            date=expense_date,
            user_id=current_user["id"],
            payment_method=request.get("payment_method", "Cash"),
        )
        background_tasks.add_task(
            trigger_budget_alert_background,
            current_user["id"],
            expense_category or "",
            expense_date or "",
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
async def fetch_expenses(current_user: dict = Depends(get_current_user)):

    try:
        result = await get_expenses_from_database(user_id=current_user["id"])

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
async def remove_expense(
    expense_id: str,
    current_user: dict = Depends(get_current_user),
):

    try:
        result = await delete_expense_from_database(
            expense_id,
            user_id=current_user["id"],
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


class UpdateExpenseRequest(BaseModel):
    amount: float = 0
    category: str = ""
    payment_method: str = ""


@app.put("/expenses/{expense_id}")
async def update_expense(
    expense_id: str,
    request: UpdateExpenseRequest,
    background_tasks: BackgroundTasks,
    current_user: dict = Depends(get_current_user),
):
    try:
        result = await update_expense_in_database(
            expense_id=expense_id,
            amount=request.amount,
            category=request.category,
            user_id=current_user["id"],
            payment_method=request.payment_method,
        )
        background_tasks.add_task(
            trigger_budget_alert_background,
            current_user["id"],
            request.category or "",
            "",
            expense_id,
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
async def create_budget(
    request: BudgetRequest,
    current_user: dict = Depends(get_current_user),
):
    try:
        result = await set_budget_in_database(
            category=request.category,
            amount=request.amount,
            year=request.year,
            month=request.month,
            user_id=current_user["id"],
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
async def update_budget(
    request: UpdateBudgetRequest,
    current_user: dict = Depends(get_current_user),
):
    try:
        result = await update_budget_in_database(
            original_category=request.original_category,
            category=request.category,
            amount=request.amount,
            year=request.year,
            month=request.month,
            user_id=current_user["id"],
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
async def get_budgets(
    year: int = 0,
    month: int = 0,
    current_user: dict = Depends(get_current_user),
):
    try:
        result = await get_budgets_from_database(
            year=year,
            month=month,
            user_id=current_user["id"],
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


@app.get("/expenses/analytics")
async def get_expenses_analytics(
    year: int = 0,
    month: int = 0,
    current_user: dict = Depends(get_current_user),
):
    try:
        analytics = await get_behavioral_analytics_from_database(
            year=year,
            month=month,
            user_id=current_user["id"],
        )
        return {
            "success": True,
            "analytics": analytics,
        }
    except ValueError as e:
        return JSONResponse(
            status_code=400,
            content={"success": False, "message": str(e)},
        )
    except Exception as e:
        return JSONResponse(
            status_code=500,
            content={"success": False, "message": str(e)},
        )


@app.get("/expenses/category-spending")
async def get_category_spending(
    start_date: str,
    end_date: str,
    current_user: dict = Depends(get_current_user),
):
    try:
        result = await get_category_spending_from_database(
            start_date=start_date,
            end_date=end_date,
            user_id=current_user["id"],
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
    month: int,
    current_user: dict = Depends(get_current_user),
):
    try:
        result = await check_budget_status_from_database(
            category=category,
            year=year,
            month=month,
            user_id=current_user["id"],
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


class CreateSplitRequest(BaseModel):
    title: str
    total_amount: float
    category: str = "Other"
    participants: list[str]
    date: str = ""
    add_to_expenses: bool = False


class SettleSplitRequest(BaseModel):
    participant_name: str = ""
    settle_all: bool = False
    settled: bool = True


@app.get("/splits")
async def fetch_splits(current_user: dict = Depends(get_current_user)):
    try:
        splits = await get_splits_from_database(user_id=current_user["id"])
        return {
            "success": True,
            "splits": splits,
        }
    except Exception as e:
        return JSONResponse(
            status_code=500,
            content={"success": False, "message": str(e)},
        )


@app.post("/splits")
async def create_split(
    request: CreateSplitRequest,
    current_user: dict = Depends(get_current_user),
):
    try:
        split = await create_split_in_database(
            title=request.title,
            total_amount=request.total_amount,
            category=request.category,
            participants=request.participants,
            date=request.date,
            add_to_expenses=request.add_to_expenses,
            user_id=current_user["id"],
        )
        return {
            "success": True,
            "split": split,
        }
    except ValueError as e:
        return JSONResponse(
            status_code=400,
            content={"success": False, "message": str(e)},
        )
    except Exception as e:
        return JSONResponse(
            status_code=500,
            content={"success": False, "message": str(e)},
        )


@app.put("/splits/{split_id}/settle")
async def settle_split(
    split_id: str,
    request: SettleSplitRequest,
    current_user: dict = Depends(get_current_user),
):
    try:
        split = await settle_split_in_database(
            split_id=split_id,
            participant_name=request.participant_name,
            settle_all=request.settle_all,
            settled=request.settled,
            user_id=current_user["id"],
        )
        return {
            "success": True,
            "split": split,
        }
    except ValueError as e:
        msg = str(e)
        status = 404 if "not found" in msg.lower() else 400
        return JSONResponse(
            status_code=status,
            content={"success": False, "message": msg},
        )
    except Exception as e:
        return JSONResponse(
            status_code=500,
            content={"success": False, "message": str(e)},
        )


@app.delete("/splits/{split_id}")
async def remove_split(
    split_id: str,
    current_user: dict = Depends(get_current_user),
):
    try:
        await delete_split_in_database(
            split_id=split_id,
            user_id=current_user["id"],
        )
        return {
            "success": True,
            "message": "Split expense deleted",
        }
    except ValueError as e:
        msg = str(e)
        status = 404 if "not found" in msg.lower() else 400
        return JSONResponse(
            status_code=status,
            content={"success": False, "message": msg},
        )
    except Exception as e:
        return JSONResponse(
            status_code=500,
            content={"success": False, "message": str(e)},
        )


class ImportExpensesCsvRequest(BaseModel):
    csv_content: str = ""
    rows: list[dict] | None = None
    auto_categorize: bool = True
    categories: list[str] = []
    dry_run: bool = False


@app.post("/expenses/import-csv")
async def import_expenses_csv(
    request: ImportExpensesCsvRequest,
    background_tasks: BackgroundTasks,
    current_user: dict = Depends(get_current_user),
):
    try:
        if request.dry_run:
            preview_rows, skipped_rows = await parse_expenses_csv(
                csv_content=request.csv_content,
                auto_categorize=request.auto_categorize,
                available_categories=request.categories,
            )
            return {
                "success": True,
                "dry_run": True,
                "rows": preview_rows,
                "skipped": skipped_rows,
                "valid_count": len(preview_rows),
                "skipped_count": len(skipped_rows),
            }

        skipped_rows: list[dict] = []
        rows_to_import = request.rows
        if rows_to_import is None:
            rows_to_import, skipped_rows = await parse_expenses_csv(
                csv_content=request.csv_content,
                auto_categorize=request.auto_categorize,
                available_categories=request.categories,
            )

        summary = await import_expenses_to_database(
            rows=rows_to_import,
            user_id=current_user["id"],
        )
        pairs = [
            (str(r.get("category") or "Other"), str(r.get("date") or ""))
            for r in rows_to_import
        ]
        background_tasks.add_task(
            trigger_bulk_budget_alerts_background,
            current_user["id"],
            pairs,
        )
        combined_skipped = skipped_rows + summary.get("skipped", [])
        return {
            "success": True,
            "dry_run": False,
            "imported_count": summary["imported_count"],
            "skipped_count": len(combined_skipped),
            "skipped": combined_skipped,
        }
    except ValueError as e:
        return JSONResponse(
            status_code=400,
            content={"success": False, "message": str(e)},
        )
    except Exception as e:
        return JSONResponse(
            status_code=500,
            content={"success": False, "message": str(e)},
        )


@app.get("/expenses/export")
async def export_expenses_csv(
    category: str = "",
    start_date: str = "",
    end_date: str = "",
    current_user: dict = Depends(get_current_user),
):
    try:
        csv_text = await export_expenses_csv_from_database(
            user_id=current_user["id"],
            category=category,
            start_date=start_date,
            end_date=end_date,
        )
        return Response(
            content=csv_text,
            media_type="text/csv; charset=utf-8",
            headers={
                "Content-Disposition": 'attachment; filename="expenses.csv"'
            },
        )
    except ValueError as e:
        return JSONResponse(
            status_code=400,
            content={"success": False, "message": str(e)},
        )
    except Exception as e:
        return JSONResponse(
            status_code=500,
            content={"success": False, "message": str(e)},
        )


class EmailDigestRequest(BaseModel):
    year: int
    month: int


@app.post("/reports/email-digest")
async def email_monthly_digest(
    request: EmailDigestRequest,
    current_user: dict = Depends(get_current_user),
):
    try:
        result = await send_monthly_spending_digest(
            user_id=current_user["id"],
            year=request.year,
            month=request.month,
        )
        return {
            "success": True,
            "message": f"Monthly spending digest sent to {result['recipient']}!",
            "digest": result,
        }
    except ValueError as e:
        return JSONResponse(
            status_code=400,
            content={"success": False, "message": str(e)},
        )
    except RuntimeError as e:
        return JSONResponse(
            status_code=503,
            content={"success": False, "message": str(e)},
        )
    except Exception as e:
        return JSONResponse(
            status_code=500,
            content={"success": False, "message": str(e)},
        )
