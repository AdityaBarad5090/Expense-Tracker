
import os
import threading
from dotenv import load_dotenv
from pymongo import MongoClient

load_dotenv()

MONGODB_URI = os.getenv("MONGODB_URI")
DB_NAME = os.getenv("DB_NAME", "ai_expense_tracker")

client = MongoClient(
    MONGODB_URI,
    serverSelectionTimeoutMS=5000,
    connectTimeoutMS=5000,
    socketTimeoutMS=10000,
    maxPoolSize=50,
    minPoolSize=5,
    retryWrites=True,
)

db = client[DB_NAME]

expenses_collection = db["expenses"]
budgets_collection = db["budgets"]
users_collection = db["users"]
splits_collection = db["splits"]
password_resets_collection = db["password_resets"]
budget_alerts_collection = db["budget_alerts"]

_index_lock = threading.Lock()
_indexes_ensured = False


def ensure_indexes():
    """Create MongoDB indexes idempotently for frequent expense and budget queries."""
    global _indexes_ensured
    if _indexes_ensured:
        return

    with _index_lock:
        if _indexes_ensured:
            return
        users_collection.create_index([("email", 1)], unique=True)
        password_resets_collection.create_index([("token_hash", 1)], unique=True)
        password_resets_collection.create_index([("email", 1), ("used", 1)])
        password_resets_collection.create_index([("expires_at", 1)], expireAfterSeconds=0)
        splits_collection.create_index([("user_id", 1), ("date", -1)])
        expenses_collection.create_index([("date", -1)])
        expenses_collection.create_index([("user_id", 1), ("date", -1)])
        expenses_collection.create_index([("user_id", 1), ("category", 1), ("date", -1)])
        expenses_collection.create_index([("user_id", 1), ("payment_method", 1), ("date", -1)])
        expenses_collection.create_index([("category", 1), ("date", -1)])
        expenses_collection.create_index([("amount", -1)])
        budgets_collection.create_index([("user_id", 1), ("period", -1), ("category", 1)])
        budgets_collection.create_index([("period", -1), ("category", 1)])
        budget_alerts_collection.create_index(
            [("user_id", 1), ("period", 1), ("category_key", 1), ("threshold", 1)],
            unique=True,
        )
        _indexes_ensured = True


def warm_up_database():
    """Pre-warm the MongoDB connection pool and ensure required indexes exist."""
    client.admin.command("ping")
    ensure_indexes()


def test_connection():
    try:
        client.admin.command("ping")
        print("MongoDB connected successfully!")

        print("Database:", DB_NAME)
        print("Collection: expenses")

    except Exception as e:
        print("MongoDB connection failed:", e)


if __name__ == "__main__":
    test_connection()
