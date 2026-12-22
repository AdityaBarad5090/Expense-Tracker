
"use client";

import { useState, useEffect, useMemo, useCallback, useSyncExternalStore } from "react";
import DataTable from "../components/DataTable";
import CategorySelect, { DEFAULT_CATEGORIES } from "../components/CategorySelect";
import PaymentMethodSelect, { DEFAULT_PAYMENT_METHODS } from "../components/PaymentMethodSelect";
import CsvImportModal from "../components/CsvImportModal";
import { authFetch } from "../lib/auth";
import { useToast } from "../components/ToastProvider";
import {
  formatMoney,
  getCurrencyInfo,
  getCurrencySnapshot,
  getServerCurrencySnapshot,
  subscribeCurrency,
} from "../lib/currency";

export default function Expenses() {
  const [title, setTitle] = useState("");
  const [amount, setAmount] = useState("");
  const [category, setCategory] = useState("Food");
  const [paymentMethod, setPaymentMethod] = useState("UPI");
  const [date, setDate] = useState("");

  const [expenses, setExpenses] = useState([]);
  const [loading, setLoading] = useState(false);
  const [message, setMessage] = useState("");
  const [editingId, setEditingId] = useState(null);
  const [isFormOpen, setIsFormOpen] = useState(false);
  const [isCsvOpen, setIsCsvOpen] = useState(false);
  const toast = useToast();
  const [suggestingCategory, setSuggestingCategory] = useState(false);
  const [aiSuggested, setAiSuggested] = useState(false);
  const [categoryManuallyChanged, setCategoryManuallyChanged] = useState(false);
  const currencyCode = useSyncExternalStore(
    subscribeCurrency,
    getCurrencySnapshot,
    getServerCurrencySnapshot
  );
  const currencySymbol = getCurrencyInfo(currencyCode).symbol;

  useEffect(() => {
    fetchExpenses();
  }, []);

  const fetchExpenses = async () => {
    try {
      const response = await authFetch("/expenses");
      if (response.status === 401) return;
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
          payment_method: expense.payment_method || "Cash",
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
    setPaymentMethod("UPI");
    setDate("");
    setSuggestingCategory(false);
    setAiSuggested(false);
    setCategoryManuallyChanged(false);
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
    setPaymentMethod(expense.payment_method || "Cash");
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
      const response = await authFetch(
        `/expenses/${expenseId}`,
        {
          method: "DELETE",
        }
      );
      if (response.status === 401) return;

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
      toast.success("Expense deleted successfully!");
    } catch (error) {
      const msg = error.message || "Something went wrong.";
      setMessage(msg);
      toast.error(msg);
    }
  };

  const handleSubmit = async (e) => {
    e.preventDefault();

    setLoading(true);
    setMessage("");

    try {
      const isEditing = editingId !== null;

      const response = await authFetch(
        isEditing
          ? `/expenses/${editingId}`
          : "/expenses",
        {
          method: isEditing ? "PUT" : "POST",
          headers: {
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            ...(isEditing ? {} : { title, date }),
            amount: Number(amount),
            category,
            payment_method: paymentMethod,
          }),
        }
      );
      if (response.status === 401) return;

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
                payment_method: paymentMethod,
              }
              : expense
          )
        );

        setMessage("Expense updated successfully!");
        toast.success("Expense updated successfully!");
      } else {
        setMessage("Expense saved successfully!");
        toast.success("Expense added successfully!");
        await fetchExpenses();
      }

      resetForm();
      setIsFormOpen(false);
    } catch (error) {
      const msg = error.message || "Something went wrong.";
      setMessage(msg);
      toast.error(msg);
    } finally {
      setLoading(false);
    }
  };

  const categoryOptions = useMemo(() => {
    const dynamic = expenses.map((e) => e.category).filter(Boolean);
    return Array.from(new Set([...DEFAULT_CATEGORIES, ...dynamic]));
  }, [expenses]);

  const paymentMethodOptions = useMemo(() => {
    const dynamic = expenses.map((e) => e.payment_method).filter(Boolean);
    return Array.from(new Set([...DEFAULT_PAYMENT_METHODS, ...dynamic]));
  }, [expenses]);

  const requestCategorySuggestion = useCallback(async (expenseTitle, signal) => {
    const clean = expenseTitle.trim();
    if (clean.length < 2) return;

    setSuggestingCategory(true);
    try {
      const response = await authFetch(
        "/expenses/suggest-category",
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            title: clean,
            categories: categoryOptions,
          }),
          signal,
        }
      );
      if (response.status === 401) return;

      const data = await response.json();
      if (response.ok && data.success && data.category) {
        setCategory(data.category);
        setAiSuggested(true);
      }
    } catch (error) {
      if (error.name !== "AbortError") {
        console.error("Category suggestion error:", error);
      }
    } finally {
      setSuggestingCategory(false);
    }
  }, [categoryOptions]);

  useEffect(() => {
    if (
      !isFormOpen ||
      editingId !== null ||
      categoryManuallyChanged ||
      title.trim().length < 3
    ) {
      return;
    }

    const controller = new AbortController();
    const timer = setTimeout(() => {
      requestCategorySuggestion(title, controller.signal);
    }, 550);

    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [title, isFormOpen, editingId, categoryManuallyChanged, requestCategorySuggestion]);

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
          {formatMoney(expense.amount, currencyCode)}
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
      key: "payment_method",
      label: "Wallet",
      render: (expense) => (
        <span className="inline-block rounded-full bg-purple-50 px-2.5 py-1 text-xs font-medium text-purple-700">
          {expense.payment_method || "Cash"}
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
    <div className="min-h-screen bg-gray-100 p-4 sm:p-6 lg:p-8">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold text-gray-800 sm:text-3xl">
            Expenses
          </h1>

          <p className="mt-1 text-sm text-gray-500 sm:mt-2 sm:text-base">
            Manage and track your daily expenses.
          </p>
        </div>

        <div className="flex w-full flex-col gap-2 sm:w-auto sm:flex-row">
          <button
            type="button"
            onClick={() => setIsCsvOpen(true)}
            className="w-full rounded-lg border border-gray-300 bg-white px-4 py-3 text-sm font-medium text-gray-700 shadow-sm hover:bg-gray-50 sm:w-auto"
          >
            📥 Import CSV
          </button>

          <button
            type="button"
            onClick={handleOpenAddForm}
            className="w-full rounded-lg bg-blue-600 px-5 py-3 font-medium text-white shadow-sm hover:bg-blue-700 sm:w-auto"
          >
            + Add Expense
          </button>
        </div>
      </div>

      {!isFormOpen && message && (
        <p className="mt-4 rounded-lg bg-blue-50 p-3 text-sm text-blue-700 sm:mt-6">
          {message}
        </p>
      )}

      {isFormOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-3 sm:p-4">
          <div className="max-h-[90vh] w-full max-w-xl overflow-y-auto rounded-xl bg-white p-5 shadow-xl sm:p-6">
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
                  Amount ({currencySymbol})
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
                <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <label className="block text-sm font-medium text-gray-700">
                      Category
                    </label>
                    {aiSuggested && (
                      <span className="rounded-full bg-blue-50 px-2 py-0.5 text-xs font-medium text-blue-700">
                        ✨ AI suggested
                      </span>
                    )}
                  </div>

                  <button
                    type="button"
                    disabled={suggestingCategory || title.trim().length < 2}
                    onClick={() => {
                      setCategoryManuallyChanged(false);
                      requestCategorySuggestion(title);
                    }}
                    className="rounded-md bg-blue-50 px-2.5 py-1 text-xs font-medium text-blue-700 hover:bg-blue-100 disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    {suggestingCategory ? "Detecting..." : "✨ AI Suggest"}
                  </button>
                </div>

                <CategorySelect
                  value={category}
                  onChange={(val) => {
                    setCategory(val);
                    setCategoryManuallyChanged(true);
                    setAiSuggested(false);
                  }}
                  existingCategories={categoryOptions}
                />
              </div>

              <div>
                <label className="mb-2 block text-sm font-medium text-gray-700">
                  Payment Method / Wallet
                </label>
                <PaymentMethodSelect
                  value={paymentMethod}
                  onChange={setPaymentMethod}
                  existingMethods={paymentMethodOptions}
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
          searchPlaceholder="Search by title, category, wallet, or date..."
          searchFields={["title", "category", "payment_method", "date"]}
          filters={[
            { type: "select", key: "category", label: "Category", options: categoryOptions },
            { type: "select", key: "payment_method", label: "Wallet", options: paymentMethodOptions },
            { type: "dateRange", key: "date", dateKey: "date" },
          ]}
          exportConfig={{
            filename: `expenses-${new Date().toISOString().slice(0, 10)}.csv`,
            columns: [
              { key: "title", label: "Title" },
              {
                key: "amount",
                label: "Amount",
                numeric: true,
                value: (row) => Number(row.amount || 0).toFixed(2),
              },
              { key: "category", label: "Category" },
              { key: "payment_method", label: "Payment Method" },
              { key: "date", label: "Date" },
            ],
            onExport: (count) => toast.success(`Exported ${count} expenses to CSV!`),
          }}
          defaultSort={{ key: "date", direction: "desc" }}
          initialPageSize={10}
          emptyMessage="No matching expenses found."
        />
      </div>

      <CsvImportModal
        isOpen={isCsvOpen}
        onClose={() => setIsCsvOpen(false)}
        onImported={fetchExpenses}
        categoryOptions={categoryOptions}
        currencyCode={currencyCode}
      />
    </div>
  );
}
