
"use client";

import { useState, useEffect, useMemo } from "react";
import DataTable from "../components/DataTable";
import CategorySelect, { DEFAULT_CATEGORIES } from "../components/CategorySelect";

export default function Expenses() {
  const [title, setTitle] = useState("");
  const [amount, setAmount] = useState("");
  const [category, setCategory] = useState("Food");
  const [date, setDate] = useState("");

  const [expenses, setExpenses] = useState([]);
  const [loading, setLoading] = useState(false);
  const [message, setMessage] = useState("");
  const [editingId, setEditingId] = useState(null);
  const [isFormOpen, setIsFormOpen] = useState(false);

  useEffect(() => {
    fetchExpenses();
  }, []);

  const fetchExpenses = async () => {
    try {
      const response = await fetch("http://127.0.0.1:8000/expenses");
      const data = await response.json();

      if (!response.ok || !data.success) {
        throw new Error(data.message || "Failed to fetch expenses");
      }

      const parsedExpenses =
        typeof data.expenses === "string"
          ? JSON.parse(data.expenses)
          : data.expenses;

      setExpenses(
        parsedExpenses.map((expense, index) => ({
          ...expense,
          id: expense._id || index,
          amount: Number(expense.amount),
        }))
      );
    } catch (error) {
      console.error("Fetch expenses error:", error);
    }
  };

  const resetForm = () => {
    setEditingId(null);
    setTitle("");
    setAmount("");
    setCategory("Food");
    setDate("");
  };

  const handleOpenAddForm = () => {
    resetForm();
    setMessage("");
    setIsFormOpen(true);
  };

  const handleEdit = (expense) => {
    setEditingId(expense._id);
    setTitle(expense.title);
    setAmount(String(expense.amount));
    setCategory(expense.category);
    setDate(expense.date);
    setMessage("");
    setIsFormOpen(true);
  };

  const handleCancelEdit = () => {
    resetForm();
    setMessage("");
    setIsFormOpen(false);
  };

  const handleDelete = async (expenseId) => {
    if (!confirm("Are you sure you want to delete this expense?")) {
      return;
    }

    try {
      const response = await fetch(
        `http://127.0.0.1:8000/expenses/${expenseId}`,
        {
          method: "DELETE",
        }
      );

      const data = await response.json();

      if (!response.ok || !data.success) {
        throw new Error(data.message || "Failed to delete expense.");
      }

      setExpenses((previous) =>
        previous.filter((expense) => expense._id !== expenseId)
      );

      if (editingId === expenseId) {
        handleCancelEdit();
      }

      setMessage("Expense deleted successfully!");
    } catch (error) {
      setMessage(error.message || "Something went wrong.");
    }
  };

  const handleSubmit = async (e) => {
    e.preventDefault();

    setLoading(true);
    setMessage("");

    try {
      const isEditing = editingId !== null;

      const response = await fetch(
        isEditing
          ? `http://127.0.0.1:8000/expenses/${editingId}`
          : "http://127.0.0.1:8000/expenses",
        {
          method: isEditing ? "PUT" : "POST",
          headers: {
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            ...(isEditing ? {} : { title, date }),
            amount: Number(amount),
            category,
          }),
        }
      );

      const data = await response.json();

      if (!response.ok || !data.success) {
        throw new Error(data.message || "Failed to save expense.");
      }

      if (isEditing) {
        setExpenses((previous) =>
          previous.map((expense) =>
            expense._id === editingId
              ? {
                  ...expense,
                  amount: Number(amount),
                  category,
                }
              : expense
          )
        );

        setMessage("Expense updated successfully!");
      } else {
        setMessage("Expense saved successfully!");
        await fetchExpenses();
      }

      resetForm();
      setIsFormOpen(false);
    } catch (error) {
      setMessage(error.message || "Something went wrong.");
    } finally {
      setLoading(false);
    }
  };

  const categoryOptions = useMemo(() => {
    const dynamic = expenses.map((e) => e.category).filter(Boolean);
    return Array.from(new Set([...DEFAULT_CATEGORIES, ...dynamic]));
  }, [expenses]);

  const expenseColumns = [
    {
      key: "title",
      label: "Title",
      render: (expense) => (
        <span className="font-medium text-gray-800">{expense.title}</span>
      ),
    },
    {
      key: "amount",
      label: "Amount",
      sortValue: (expense) => Number(expense.amount),
      render: (expense) => (
        <span className="font-medium text-gray-800">
          ₹{expense.amount.toFixed(2)}
        </span>
      ),
    },
    {
      key: "category",
      label: "Category",
      render: (expense) => (
        <span className="inline-block rounded-full bg-blue-50 px-2.5 py-1 text-xs font-medium text-blue-700">
          {expense.category}
        </span>
      ),
    },
    {
      key: "date",
      label: "Date",
    },
    {
      key: "actions",
      label: "Actions",
      sortable: false,
      render: (expense) => (
        <div className="flex gap-2">
          <button
            onClick={() => handleEdit(expense)}
            className="rounded-lg bg-blue-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-blue-700"
          >
            Edit
          </button>

          <button
            onClick={() => handleDelete(expense._id)}
            className="rounded-lg bg-red-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-red-700"
          >
            Delete
          </button>
        </div>
      ),
    },
  ];

  return (
    <div className="min-h-screen bg-gray-100 p-8">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-3xl font-bold text-gray-800">
            Expenses
          </h1>

          <p className="mt-2 text-gray-500">
            Manage and track your daily expenses.
          </p>
        </div>

        <button
          type="button"
          onClick={handleOpenAddForm}
          className="rounded-lg bg-blue-600 px-5 py-3 font-medium text-white shadow-sm hover:bg-blue-700"
        >
          + Add Expense
        </button>
      </div>

      {!isFormOpen && message && (
        <p className="mt-6 rounded-lg bg-blue-50 p-3 text-sm text-blue-700">
          {message}
        </p>
      )}

      {isFormOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="w-full max-w-xl rounded-xl bg-white p-6 shadow-xl">
            <div className="mb-6 flex items-center justify-between">
              <h2 className="text-xl font-bold text-gray-800">
                {editingId ? "Edit Expense" : "Add New Expense"}
              </h2>

              <button
                type="button"
                onClick={handleCancelEdit}
                className="rounded-lg px-2 py-1 text-gray-400 hover:bg-gray-100 hover:text-gray-600"
                aria-label="Close form"
              >
                ✕
              </button>
            </div>

            <form onSubmit={handleSubmit} className="space-y-5">
              <div>
                <label className="mb-2 block text-sm font-medium text-gray-700">
                  Expense Title
                </label>
                <input
                  type="text"
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder="Enter expense title"
                  required
                  disabled={editingId !== null}
                  className="w-full rounded-lg border border-gray-300 p-3 disabled:bg-gray-100"
                />
              </div>

              <div>
                <label className="mb-2 block text-sm font-medium text-gray-700">
                  Amount (₹)
                </label>
                <input
                  type="number"
                  value={amount}
                  onChange={(e) => setAmount(e.target.value)}
                  placeholder="Enter amount"
                  min="0.01"
                  step="0.01"
                  required
                  className="w-full rounded-lg border border-gray-300 p-3"
                />
              </div>

              <div>
                <label className="mb-2 block text-sm font-medium text-gray-700">
                  Category
                </label>
                <CategorySelect
                  value={category}
                  onChange={setCategory}
                  existingCategories={categoryOptions}
                />
              </div>

              <div>
                <label className="mb-2 block text-sm font-medium text-gray-700">
                  Date
                </label>
                <input
                  type="date"
                  value={date}
                  onChange={(e) => setDate(e.target.value)}
                  required
                  disabled={editingId !== null}
                  className="w-full rounded-lg border border-gray-300 p-3 disabled:bg-gray-100"
                />
              </div>

              <div className="flex gap-3">
                <button
                  type="submit"
                  disabled={loading}
                  className="flex-1 rounded-lg bg-blue-600 px-5 py-3 font-medium text-white hover:bg-blue-700 disabled:opacity-50"
                >
                  {loading
                    ? "Please wait..."
                    : editingId
                    ? "Update Expense"
                    : "Add Expense"}
                </button>

                <button
                  type="button"
                  onClick={handleCancelEdit}
                  className="rounded-lg bg-gray-200 px-5 py-3 font-medium text-gray-700 hover:bg-gray-300"
                >
                  Cancel
                </button>
              </div>

              {message && (
                <p className="text-center text-sm text-red-600">
                  {message}
                </p>
              )}
            </form>
          </div>
        </div>
      )}

      <div className="mt-8">
        <DataTable
          title="All Expenses"
          data={expenses}
          columns={expenseColumns}
          searchPlaceholder="Search by title, category, or date..."
          searchFields={["title", "category", "date"]}
          filters={[
            { type: "select", key: "category", label: "Category", options: categoryOptions },
            { type: "dateRange", key: "date", dateKey: "date" },
          ]}
          defaultSort={{ key: "date", direction: "desc" }}
          initialPageSize={10}
          emptyMessage="No matching expenses found."
        />
      </div>
    </div>
  );
}
