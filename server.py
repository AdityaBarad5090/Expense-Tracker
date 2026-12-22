import json
import re
from datetime import datetime
from bson import ObjectId
from bson.errors import InvalidId
from mcp.server.fastmcp import FastMCP
from database import expenses_collection, budgets_collection

mcp = FastMCP("AI Expense Tracker")


def _case_insensitive_exact(value: str) -> dict:
    """Build a case-insensitive exact-match MongoDB regex filter."""
    return {
        "$regex": f"^{re.escape(value)}$",
        "$options": "i",
    }


def _apply_user_scope(filters: dict, user_id: str) -> dict:
    """Scope a MongoDB query filter to a specific user_id when provided."""
    clean_user_id = user_id.strip()
    if clean_user_id:
        filters["user_id"] = clean_user_id
    return filters


@mcp.tool()
def add_expense(
    title: str,
    amount: float,
    category: str,
    date: str = "",
    user_id: str = "",
    payment_method: str = "Cash",
) -> str:
    """Add a new expense to the database."""

    if amount <= 0:
        return "Error: Amount must be greater than zero."

    if not title.strip() or not category.strip():
        return "Error: Title and category are required."

    expense_date = date.strip() if date.strip() else datetime.now().strftime("%Y-%m-%d")

    try:
        datetime.strptime(expense_date, "%Y-%m-%d")
    except ValueError:
        return "Error: Date must be in YYYY-MM-DD format."

    clean_payment_method = (payment_method or "").strip() or "Cash"

    expense = {
        "title": title.strip(),
        "amount": amount,
        "category": category.strip(),
        "payment_method": clean_payment_method,
        "date": expense_date,
        "created_at": datetime.now()
    }
    if user_id.strip():
        expense["user_id"] = user_id.strip()

    result = expenses_collection.insert_one(expense)

    return f"Expense added successfully! Expense ID: {result.inserted_id}"


@mcp.tool()
def get_expenses(
    category: str = "",
    date: str = "",
    start_date: str = "",
    end_date: str = "",
    user_id: str = "",
    payment_method: str = "",
) -> str:
    """Get expenses filtered by category, payment method, date, or date range."""

    filters = _apply_user_scope({}, user_id)

    if category.strip():
        filters["category"] = _case_insensitive_exact(category.strip())

    if payment_method.strip():
        filters["payment_method"] = _case_insensitive_exact(payment_method.strip())

    if date.strip():
        try:
            datetime.strptime(date, "%Y-%m-%d")
        except ValueError:
            return "Error: Date must be in YYYY-MM-DD format."

        filters["date"] = date

    if start_date.strip() or end_date.strip():
        try:
            if start_date.strip():
                datetime.strptime(start_date, "%Y-%m-%d")

            if end_date.strip():
                datetime.strptime(end_date, "%Y-%m-%d")
        except ValueError:
            return "Error: Dates must use YYYY-MM-DD format."

        if start_date.strip() and end_date.strip():
            if start_date > end_date:
                return "Error: Start date cannot be after end date."

        date_filter = {}

        if start_date.strip():
            date_filter["$gte"] = start_date

        if end_date.strip():
            date_filter["$lte"] = end_date

        filters["date"] = date_filter

    expenses = list(
        expenses_collection.find(
            filters,
            {"title": 1, "amount": 1, "category": 1, "payment_method": 1, "date": 1},
        )
        .sort("date", -1)
        .limit(100)
    )

    result = []

    for expense in expenses:
        result.append({
            "_id": str(expense["_id"]),
            "title": expense["title"],
            "amount": float(expense["amount"]),
            "category": expense["category"],
            "payment_method": expense.get("payment_method") or "Cash",
            "date": expense["date"]
        })

    return json.dumps(result)


@mcp.tool()
def get_category_wise_spending(
    start_date: str,
    end_date: str,
    user_id: str = "",
) -> str:
    """Calculate category-wise spending for a date range."""

    try:
        start = datetime.strptime(start_date, "%Y-%m-%d")
        end = datetime.strptime(end_date, "%Y-%m-%d")
    except ValueError:
        return "Error: Dates must use YYYY-MM-DD format."

    if start > end:
        return "Error: Start date cannot be after end date."

    match_filter = _apply_user_scope(
        {
            "date": {
                "$gte": start_date,
                "$lte": end_date,
            }
        },
        user_id,
    )

    pipeline = [
        {
            "$match": match_filter
        },
        {
            "$group": {
                "_id": "$category",
                "total": {"$sum": "$amount"},
                "count": {"$sum": 1}
            }
        },
        {
            "$sort": {"total": -1}
        }
    ]

    results = list(expenses_collection.aggregate(pipeline))

    if not results:
        return (
            f"No expenses found between "
            f"{start_date} and {end_date}."
        )

    total_spending = sum(item["total"] for item in results)

    lines = [
        f"Category-wise Spending Report: {start_date} to {end_date}",
        f"Total Spending: {total_spending:.2f}",
        "",
        "Category Breakdown:"
    ]

    for item in results:
        lines.append(
            f"{item['_id']}: {item['total']:.2f} "
            f"({item['count']} expenses)"
        )

    lines.append(f"\nHighest Spending Category: {results[0]['_id']}")

    return "\n".join(lines)



@mcp.tool()
def get_wallet_spending(
    start_date: str,
    end_date: str,
    user_id: str = "",
) -> str:
    """Calculate spending breakdown by payment method / wallet for a date range."""

    try:
        start = datetime.strptime(start_date, "%Y-%m-%d")
        end = datetime.strptime(end_date, "%Y-%m-%d")
    except ValueError:
        return "Error: Dates must use YYYY-MM-DD format."

    if start > end:
        return "Error: Start date cannot be after end date."

    match_filter = _apply_user_scope(
        {
            "date": {
                "$gte": start_date,
                "$lte": end_date,
            }
        },
        user_id,
    )

    pipeline = [
        {"$match": match_filter},
        {
            "$group": {
                "_id": {"$ifNull": ["$payment_method", "Cash"]},
                "total": {"$sum": "$amount"},
                "count": {"$sum": 1},
            }
        },
        {"$sort": {"total": -1}},
    ]

    results = list(expenses_collection.aggregate(pipeline))
    if not results:
        return f"No expenses found between {start_date} and {end_date}."

    total_spending = sum(item["total"] for item in results)
    lines = [
        f"Payment Method Spending Report: {start_date} to {end_date}",
        f"Total Spending: {total_spending:.2f}",
        "",
        "Wallet Breakdown:",
    ]
    for item in results:
        lines.append(
            f"{item['_id']}: {item['total']:.2f} ({item['count']} expenses)"
        )
    lines.append(f"\nTop Payment Method: {results[0]['_id']}")
    return "\n".join(lines)


@mcp.tool()
def delete_expense(expense_id: str, user_id: str = "") -> str:
    """Delete an expense using its unique MongoDB ID."""

    expense_id = expense_id.strip()

    if not expense_id:
        return "Error: Expense ID is required."

    try:
        object_id = ObjectId(expense_id)
    except (InvalidId, TypeError):
        return "Error: Invalid expense ID."

    result = expenses_collection.delete_one(
        _apply_user_scope({"_id": object_id}, user_id)
    )

    if result.deleted_count == 1:
        return f"Expense {expense_id} deleted successfully."

    return "Error: No expense found with that ID."


@mcp.tool()
def update_expense(
    expense_id: str,
    amount: float = 0,
    category: str = "",
    user_id: str = "",
    payment_method: str = "",
) -> str:
    """Update an expense using its unique MongoDB ID."""

    expense_id = expense_id.strip()
    category = category.strip()
    payment_method = (payment_method or "").strip()

    if not expense_id:
        return "Error: Expense ID is required."

    try:
        object_id = ObjectId(expense_id)
    except (InvalidId, TypeError):
        return "Error: Invalid expense ID."

    if amount < 0:
        return "Error: Amount cannot be negative."

    if amount == 0 and not category and not payment_method:
        return "Error: Provide a new amount, category, or payment method."

    update_fields = {}

    if amount > 0:
        update_fields["amount"] = amount

    if category:
        update_fields["category"] = category

    if payment_method:
        update_fields["payment_method"] = payment_method

    result = expenses_collection.update_one(
        _apply_user_scope({"_id": object_id}, user_id),
        {"$set": update_fields}
    )

    if result.matched_count == 0:
        return "Error: No expense found with that ID."

    return f"Expense {expense_id} updated successfully."



@mcp.tool()
def set_monthly_budget(
    category: str,
    amount: float,
    year: int,
    month: int,
    user_id: str = "",
) -> str:
    """Set or update a monthly budget for an expense category."""

    category = category.strip()

    if not category:
        return "Error: Category is required."

    if amount <= 0:
        return "Error: Budget amount must be greater than zero."

    if year < 2000 or year > 2100:
        return "Error: Please enter a valid year."

    if month < 1 or month > 12:
        return "Error: Month must be between 1 and 12."

    budget_period = f"{year}-{month:02d}"
    budget_filter = _apply_user_scope(
        {
            "category": _case_insensitive_exact(category),
            "period": budget_period,
        },
        user_id,
    )
    budget_set = {
        "category": category,
        "period": budget_period,
        "amount": amount,
    }
    if user_id.strip():
        budget_set["user_id"] = user_id.strip()

    budgets_collection.update_one(
        budget_filter,
        {"$set": budget_set},
        upsert=True
    )

    return (
        f"Monthly budget set successfully!\n"
        f"Category: {category}\n"
        f"Period: {budget_period}\n"
        f"Budget: {amount:.2f}"
    )


@mcp.tool()
def update_monthly_budget(
    original_category: str,
    category: str,
    amount: float,
    year: int,
    month: int,
    user_id: str = "",
) -> str:
    """Update an existing monthly budget's category or amount."""

    original_category = original_category.strip()
    category = category.strip()

    if not original_category or not category:
        return "Error: Category is required."

    if amount <= 0:
        return "Error: Budget amount must be greater than zero."

    if year < 2000 or year > 2100:
        return "Error: Please enter a valid year."

    if month < 1 or month > 12:
        return "Error: Month must be between 1 and 12."

    budget_period = f"{year}-{month:02d}"

    existing = budgets_collection.find_one(
        _apply_user_scope(
            {
                "category": _case_insensitive_exact(original_category),
                "period": budget_period,
            },
            user_id,
        ),
        {"_id": 1},
    )
    if not existing:
        return f"Error: No budget found for {original_category} in {budget_period}."

    if original_category.lower() != category.lower():
        conflict = budgets_collection.find_one(
            _apply_user_scope(
                {
                    "category": _case_insensitive_exact(category),
                    "period": budget_period,
                },
                user_id,
            ),
            {"_id": 1},
        )
        if conflict:
            return f"Error: A budget for {category} already exists in {budget_period}."

    budgets_collection.update_one(
        {"_id": existing["_id"]},
        {
            "$set": {
                "category": category,
                "amount": amount,
            }
        },
    )

    return (
        f"Monthly budget updated successfully!\n"
        f"Category: {category}\n"
        f"Period: {budget_period}\n"
        f"Budget: {amount:.2f}"
    )


@mcp.tool()
def get_monthly_budget(
    category: str,
    year: int,
    month: int,
    user_id: str = "",
) -> str:
    """Get the saved monthly budget for a category."""

    category = category.strip()

    if not category:
        return "Error: Category is required."

    if year < 2000 or year > 2100:
        return "Error: Please enter a valid year."

    if month < 1 or month > 12:
        return "Error: Month must be between 1 and 12."

    budget_period = f"{year}-{month:02d}"

    budget = budgets_collection.find_one(
        _apply_user_scope(
            {
                "category": _case_insensitive_exact(category),
                "period": budget_period,
            },
            user_id,
        ),
        {"category": 1, "period": 1, "amount": 1},
    )

    if not budget:
        return (
            f"No budget found for {category} "
            f"in {budget_period}."
        )

    return (
        f"Monthly Budget\n"
        f"Category: {budget['category']}\n"
        f"Period: {budget['period']}\n"
        f"Budget Amount: {budget['amount']:.2f}"
    )



@mcp.tool()
def check_budget_status(
    category: str,
    year: int,
    month: int,
    user_id: str = "",
) -> str:
    """Compare monthly category spending against its budget and generate alerts."""

    category = category.strip()

    if not category:
        return "Error: Category is required."

    if year < 2000 or year > 2100:
        return "Error: Please enter a valid year."

    if month < 1 or month > 12:
        return "Error: Month must be between 1 and 12."

    period = f"{year}-{month:02d}"

    budget = budgets_collection.find_one(
        _apply_user_scope(
            {
                "category": _case_insensitive_exact(category),
                "period": period,
            },
            user_id,
        ),
        {"amount": 1},
    )

    if not budget:
        return f"No budget found for {category} in {period}."

    agg_result = list(expenses_collection.aggregate([
        {
            "$match": _apply_user_scope(
                {
                    "category": _case_insensitive_exact(category),
                    "date": {"$regex": f"^{period}"},
                },
                user_id,
            )
        },
        {
            "$group": {
                "_id": None,
                "total": {"$sum": "$amount"},
            }
        },
    ]))

    total_spent = float(agg_result[0]["total"]) if agg_result else 0.0

    budget_amount = budget["amount"]
    remaining = budget_amount - total_spent

    percentage = (
        (total_spent / budget_amount) * 100
        if budget_amount > 0 else 0
    )

    if percentage >= 100:
        status = "Over budget"
        alert = "ALERT: You have exceeded your monthly budget!"

    elif percentage >= 80:
        status = "Warning"
        alert = "WARNING: You have used 80% or more of your monthly budget."

    else:
        status = "Within budget"
        alert = "Your spending is within the safe budget limit."

    return (
        f"Budget Status: {category} - {period}\n"
        f"Monthly Budget: {budget_amount:.2f}\n"
        f"Total Spent: {total_spent:.2f}\n"
        f"Remaining Budget: {remaining:.2f}\n"
        f"Budget Used: {percentage:.2f}%\n"
        f"Status: {status}\n"
        f"{alert}"
    )


@mcp.tool()
def get_all_budgets(
    year: int = 0,
    month: int = 0,
    user_id: str = "",
) -> str:
    """List all saved budgets, optionally filtered by year and month."""

    if year != 0 and (year < 2000 or year > 2100):
        return "Error: Please enter a valid year."

    if month != 0 and (month < 1 or month > 12):
        return "Error: Month must be between 1 and 12."

    filters = _apply_user_scope({}, user_id)

    if year != 0 and month != 0:
        filters["period"] = f"{year}-{month:02d}"
    elif year != 0:
        filters["period"] = {
            "$regex": f"^{year}-"
        }
    elif month != 0:
        filters["period"] = {
            "$regex": f"-{month:02d}$"
        }

    budgets = list(
        budgets_collection.find(
            filters,
            {"category": 1, "period": 1, "amount": 1},
        ).sort("period", -1)
    )

    if not budgets:
        return "No budgets found."

    lines = ["Saved Monthly Budgets:"]

    for budget in budgets:
        lines.append(
            f"Category: {budget['category']} | "
            f"Period: {budget['period']} | "
            f"Budget: {budget['amount']:.2f}"
        )

    return "\n".join(lines)


@mcp.tool()
def get_monthly_budget_report(
    year: int,
    month: int,
    user_id: str = "",
) -> str:
    """Compare all saved category budgets with monthly spending."""

    if year < 2000 or year > 2100:
        return "Error: Please enter a valid year."

    if month < 1 or month > 12:
        return "Error: Month must be between 1 and 12."

    period = f"{year}-{month:02d}"

    budgets = list(
        budgets_collection.find(
            _apply_user_scope({"period": period}, user_id),
            {"category": 1, "amount": 1},
        )
    )

    if not budgets:
        return f"No budgets found for {period}."

    # Aggregate all category totals for the month in a single DB query (avoids N+1)
    spending_rows = expenses_collection.aggregate([
        {"$match": _apply_user_scope({"date": {"$regex": f"^{period}"}}, user_id)},
        {
            "$group": {
                "_id": {"$toLower": "$category"},
                "total": {"$sum": "$amount"},
            }
        },
    ])
    spending_by_category = {
        row["_id"]: float(row["total"])
        for row in spending_rows
        if row.get("_id")
    }

    lines = [f"Monthly Budget Report: {period}"]

    total_budget = 0
    total_spent = 0

    for budget in budgets:
        category = budget["category"]
        budget_amount = budget["amount"]

        spent = spending_by_category.get(category.strip().lower(), 0.0)
        remaining = budget_amount - spent
        status = "Over budget" if remaining < 0 else "Within budget"

        total_budget += budget_amount
        total_spent += spent

        lines.append(
            f"\nCategory: {category}\n"
            f"Budget: {budget_amount:.2f}\n"
            f"Spent: {spent:.2f}\n"
            f"Remaining: {remaining:.2f}\n"
            f"Status: {status}"
        )

    lines.append("\nOverall Summary:")
    lines.append(f"Total Budget: {total_budget:.2f}")
    lines.append(f"Total Spent in Budgeted Categories: {total_spent:.2f}")
    lines.append(f"Overall Remaining: {total_budget - total_spent:.2f}")

    return "\n".join(lines)


@mcp.tool()
def get_highest_expense(
    category: str = "",
    year: int = 0,
    month: int = 0,
    user_id: str = "",
) -> str:
    """Find the highest expense, optionally filtered by category and month."""

    if year != 0 and (year < 2000 or year > 2100):
        return "Error: Please enter a valid year."

    if month != 0 and (month < 1 or month > 12):
        return "Error: Month must be between 1 and 12."

    if month != 0 and year == 0:
        return "Error: Provide a year when specifying a month."

    filters = _apply_user_scope({}, user_id)

    if category.strip():
        filters["category"] = _case_insensitive_exact(category.strip())

    if year != 0:
        if month != 0:
            filters["date"] = {
                "$regex": f"^{year}-{month:02d}"
            }
        else:
            filters["date"] = {
                "$regex": f"^{year}-"
            }

    expense = expenses_collection.find_one(
        filters,
        sort=[("amount", -1)]
    )

    if not expense:
        return "No matching expenses found."

    return (
        f"Highest Expense:\n"
        f"ID: {expense['_id']}\n"
        f"Title: {expense['title']}\n"
        f"Amount: {expense['amount']:.2f}\n"
        f"Category: {expense['category']}\n"
        f"Date: {expense['date']}"
    )


@mcp.tool()
def compare_monthly_spending(
    year1: int,
    month1: int,
    year2: int,
    month2: int,
    category: str = "",
    user_id: str = "",
) -> str:
    """Compare spending between two months, optionally by category."""

    if not (2000 <= year1 <= 2100 and 2000 <= year2 <= 2100):
        return "Error: Please enter valid years."

    if not (1 <= month1 <= 12 and 1 <= month2 <= 12):
        return "Error: Months must be between 1 and 12."

    def get_total(year: int, month: int) -> float:
        period = f"{year}-{month:02d}"

        filters = _apply_user_scope(
            {"date": {"$regex": f"^{period}"}},
            user_id,
        )

        if category.strip():
            filters["category"] = _case_insensitive_exact(category.strip())

        result = list(expenses_collection.aggregate([
            {"$match": filters},
            {"$group": {"_id": None, "total": {"$sum": "$amount"}}}
        ]))

        return result[0]["total"] if result else 0.0

    total1 = get_total(year1, month1)
    total2 = get_total(year2, month2)

    difference = total2 - total1

    if total1 == 0:
        percentage = None
    else:
        percentage = (difference / total1) * 100

    label1 = f"{year1}-{month1:02d}"
    label2 = f"{year2}-{month2:02d}"

    lines = [
        f"Monthly Spending Comparison: {label1} vs {label2}",
        f"{label1} Spending: {total1:.2f}",
        f"{label2} Spending: {total2:.2f}",
        f"Difference: {difference:+.2f}"
    ]

    if percentage is not None:
        lines.append(f"Percentage Change: {percentage:+.2f}%")
    else:
        lines.append("Percentage Change: Not available (first month has zero spending).")

    if difference > 0:
        lines.append("Result: Spending increased.")
    elif difference < 0:
        lines.append("Result: Spending decreased.")
    else:
        lines.append("Result: Spending stayed the same.")

    return "\n".join(lines)



@mcp.tool()
def get_expense_insights(
    year: int,
    month: int,
    user_id: str = "",
) -> str:
    """Retrieve expense statistics for AI-powered financial insights."""

    if not (2000 <= year <= 2100):
        return "Error: Please enter a valid year."

    if not (1 <= month <= 12):
        return "Error: Month must be between 1 and 12."

    period = f"{year}-{month:02d}"

    result = list(expenses_collection.aggregate([
        {
            "$match": _apply_user_scope(
                {"date": {"$regex": f"^{period}"}},
                user_id,
            )
        },
        {
            "$group": {
                "_id": "$category",
                "total": {"$sum": "$amount"},
                "count": {"$sum": 1},
                "average": {"$avg": "$amount"}
            }
        },
        {
            "$sort": {"total": -1}
        }
    ]))

    if not result:
        return f"No expenses found for {period}."

    lines = [f"Expense Insights Data for {period}:"]

    total_spending = sum(item["total"] for item in result)

    lines.append(f"Total Spending: {total_spending:.2f}")
    lines.append(f"Total Categories: {len(result)}")

    for item in result:
        lines.append(
            f"Category: {item['_id']} | "
            f"Total: {item['total']:.2f} | "
            f"Count: {item['count']} | "
            f"Average: {item['average']:.2f}"
        )

    return "\n".join(lines)


if __name__ == "__main__":
    mcp.run()
