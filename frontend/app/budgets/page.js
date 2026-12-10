
"use client";

import { useState, useEffect, useMemo, useSyncExternalStore } from "react";
import DataTable from "../components/DataTable";
import CategorySelect from "../components/CategorySelect";
import { authFetch } from "../lib/auth";
import { useToast } from "../components/ToastProvider";
import {
  formatMoney,
  getCurrencyInfo,
  getCurrencySnapshot,
  getServerCurrencySnapshot,
  subscribeCurrency,
} from "../lib/currency";

export default function Budgets() {
  const today = new Date();

  const [category, setCategory] = useState("Food");
  const [amount, setAmount] = useState("");
  const [budgets, setBudgets] = useState([]);
  const [loading, setLoading] = useState(false);
  const [message, setMessage] = useState("");
  const [isFormOpen, setIsFormOpen] = useState(false);
  const [editingCategory, setEditingCategory] = useState(null);
  const toast = useToast();
  const currencyCode = useSyncExternalStore(
    subscribeCurrency,
    getCurrencySnapshot,
    getServerCurrencySnapshot
  );
  const currencySymbol = getCurrencyInfo(currencyCode).symbol;

  const year = today.getFullYear();
  const month = today.getMonth() + 1;

  const fetchBudgets = async () => {
    try {
      const startDate = `${year}-${String(month).padStart(2, "0")}-01`;
      const lastDay = new Date(year, month, 0).getDate();
      const endDate = `${year}-${String(month).padStart(2, "0")}-${String(lastDay).padStart(2, "0")}`;

      const [budgetResponse, spendingResponse] = await Promise.all([
        authFetch(`/budgets?year=${year}&month=${month}`),
        authFetch(
          `/expenses/category-spending?start_date=${startDate}&end_date=${endDate}`
        ),
      ]);

      if (budgetResponse.status === 401 || spendingResponse.status === 401) {
        return;
      }

      const [budgetData, spendingData] = await Promise.all([
        budgetResponse.json(),
        spendingResponse.json(),
      ]);

      if (!budgetResponse.ok || !budgetData.success) {
        throw new Error(budgetData.message || "Failed to fetch budgets.");
      }

      if (!spendingResponse.ok || !spendingData.success) {
        throw new Error(
          spendingData.message || "Failed to fetch category spending."
        );
      }

      const categorySpending = {};
      const spendingLines = (spendingData.spending || "").split("\n");

      spendingLines.forEach((line) => {
        const match = line.match(
          /^(.+?):\s*([\d.]+)\s*\(\d+\s+expenses?\)$/i
        );

        if (match) {
          categorySpending[match[1].trim().toLowerCase()] = Number(match[2]);
        }
      });

      const budgetText = budgetData.budgets;

      if (!budgetText || budgetText === "No budgets found.") {
        setBudgets([]);
        return;
      }

      const parsedBudgets = budgetText
        .split("\n")
        .filter((line) => line.startsWith("Category:"))
        .map((line, index) => {
          const match = line.match(
            /Category: (.*?) \| Period: (.*?) \| Budget: ([\d.]+)/
          );

          if (!match) return null;

          const budgetCategory = match[1];

          return {
            id: index,
            category: budgetCategory,
            period: match[2],
            amount: Number(match[3]),
            spent:
              categorySpending[budgetCategory.trim().toLowerCase()] || 0,
          };
        })
        .filter(Boolean);

      // Fetch individual budget status and alerts
      const budgetsWithStatus = await Promise.all(
        parsedBudgets.map(async (budget) => {
          try {
            const response = await authFetch(
              `/budgets/status?category=${encodeURIComponent(
                budget.category
              )}&year=${year}&month=${month}`
            );

            const data = await response.json();

            if (!response.ok || !data.success) {
              throw new Error(data.message || "Failed to fetch budget status.");
            }

            const status = data.status || "";

            let alertType = "safe";
            let alertMessage = "Your spending is within the safe budget limit.";

            if (status.includes("Over budget")) {
              alertType = "danger";
              alertMessage = "You have exceeded your monthly budget!";
            } else if (status.includes("Warning")) {
              alertType = "warning";
              alertMessage = "You have used 80% or more of your monthly budget.";
            }

            return {
              ...budget,
              alertType,
              alertMessage,
            };
          } catch (error) {
            console.error(
              `Budget status error for ${budget.category}:`,
              error
            );

            return {
              ...budget,
              alertType: "safe",
              alertMessage: "Budget status unavailable.",
            };
          }
        })
      );

      setBudgets(budgetsWithStatus);
    } catch (error) {
      console.error("Fetch budgets error:", error);
      setMessage(error.message);
    }
  };

  useEffect(() => {
    fetchBudgets();
  }, []);

  const handleSubmit = async (e) => {
    e.preventDefault();

    setLoading(true);
    setMessage("");

    try {
      const isEditing = editingCategory !== null;

      const response = await authFetch("/budgets", {
        method: isEditing ? "PUT" : "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify(
          isEditing
            ? {
                original_category: editingCategory,
                category,
                amount: Number(amount),
                year,
                month,
              }
            : {
                category,
                amount: Number(amount),
                year,
                month,
              }
        ),
      });

      const data = await response.json();

      if (!response.ok || !data.success) {
        throw new Error(data.message || "Failed to save budget.");
      }

      const successMsg = isEditing
        ? "Monthly budget updated successfully!"
        : "Monthly budget saved successfully!";
      setMessage(successMsg);
      toast.success(successMsg);
      setEditingCategory(null);
      setAmount("");
      setCategory("Food");
      setIsFormOpen(false);

      await fetchBudgets();
    } catch (error) {
      const msg = error.message || "Something went wrong.";
      setMessage(msg);
      toast.error(msg);
    } finally {
      setLoading(false);
    }
  };

  const handleOpenForm = () => {
    setEditingCategory(null);
    setMessage("");
    setAmount("");
    setCategory("Food");
    setIsFormOpen(true);
  };

  const handleEdit = (budget) => {
    setEditingCategory(budget.category);
    setCategory(budget.category);
    setAmount(String(budget.amount));
    setMessage("");
    setIsFormOpen(true);
  };

  const handleCloseForm = () => {
    setEditingCategory(null);
    setMessage("");
    setAmount("");
    setCategory("Food");
    setIsFormOpen(false);
  };

  const budgetCategoryOptions = useMemo(() => {
    return Array.from(new Set(budgets.map((b) => b.category).filter(Boolean)));
  }, [budgets]);

  const budgetColumns = [
    {
      key: "category",
      label: "Category",
      render: (b) => (
        <span className="font-medium text-gray-800">{b.category}</span>
      ),
    },
    {
      key: "period",
      label: "Period",
    },
    {
      key: "amount",
      label: "Monthly Budget",
      sortValue: (b) => Number(b.amount),
      render: (b) => formatMoney(b.amount, currencyCode),
    },
    {
      key: "spent",
      label: "Spent",
      sortValue: (b) => Number(b.spent),
      render: (b) => formatMoney(b.spent, currencyCode),
    },
    {
      key: "remaining",
      label: "Remaining",
      sortValue: (b) => b.amount - b.spent,
      render: (b) => {
        const remaining = b.amount - b.spent;
        return (
          <span
            className={`font-medium ${
              remaining < 0 ? "text-red-600" : "text-green-600"
            }`}
          >
            {formatMoney(remaining, currencyCode)}
          </span>
        );
      },
    },
    {
      key: "usedPct",
      label: "Used %",
      sortValue: (b) => (b.amount > 0 ? (b.spent / b.amount) * 100 : 0),
      render: (b) => {
        const pct = b.amount > 0 ? (b.spent / b.amount) * 100 : 0;
        return `${pct.toFixed(1)}%`;
      },
    },
    {
      key: "alertType",
      label: "Status",
      render: (b) => {
        const label =
          b.alertType === "danger"
            ? "Over budget"
            : b.alertType === "warning"
            ? "Warning"
            : "Within budget";
        const badgeStyle =
          b.alertType === "danger"
            ? "bg-red-100 text-red-700"
            : b.alertType === "warning"
            ? "bg-yellow-100 text-yellow-700"
            : "bg-green-100 text-green-700";
        return (
          <span
            className={`inline-block rounded-full px-2.5 py-1 text-xs font-medium ${badgeStyle}`}
          >
            {label}
          </span>
        );
      },
    },
    {
      key: "actions",
      label: "Actions",
      sortable: false,
      render: (b) => (
        <button
          type="button"
          onClick={() => handleEdit(b)}
          className="rounded-lg bg-blue-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-blue-700"
        >
          Edit
        </button>
      ),
    },
  ];

  return (
    <div className="min-h-screen bg-gray-100 p-4 sm:p-6 lg:p-8">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold text-gray-800 sm:text-3xl">
            Monthly Budgets
          </h1>

          <p className="mt-1 text-sm text-gray-500 sm:mt-2 sm:text-base">
            Set and manage your monthly spending limits.
          </p>
        </div>

        <button
          type="button"
          onClick={handleOpenForm}
          className="w-full rounded-lg bg-blue-600 px-5 py-3 font-medium text-white shadow-sm hover:bg-blue-700 sm:w-auto"
        >
          + Add Budget
        </button>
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
                {editingCategory ? "Edit Monthly Budget" : "Set Monthly Budget"}
              </h2>

              <button
                type="button"
                onClick={handleCloseForm}
                className="rounded-lg px-2 py-1 text-gray-400 hover:bg-gray-100 hover:text-gray-600"
                aria-label="Close form"
              >
                ✕
              </button>
            </div>

            <form onSubmit={handleSubmit} className="space-y-5">
              <div>
                <label className="mb-2 block font-medium text-gray-700">
                  Category
                </label>

                <CategorySelect
                  value={category}
                  onChange={setCategory}
                  existingCategories={budgetCategoryOptions}
                />
              </div>

              <div>
                <label className="mb-2 block font-medium text-gray-700">
                  Budget Amount ({currencySymbol})
                </label>

                <input
                  type="number"
                  value={amount}
                  onChange={(e) => setAmount(e.target.value)}
                  placeholder="Enter monthly budget"
                  min="0.01"
                  step="0.01"
                  required
                  className="w-full rounded-lg border border-gray-300 p-3"
                />
              </div>

              <p className="text-sm text-gray-500">
                Budget Period: {year}-{String(month).padStart(2, "0")}
              </p>

              <div className="flex gap-3">
                <button
                  type="submit"
                  disabled={loading}
                  className="flex-1 rounded-lg bg-blue-600 p-3 font-medium text-white hover:bg-blue-700 disabled:opacity-50"
                >
                  {loading
                    ? "Saving..."
                    : editingCategory
                    ? "Update Budget"
                    : "Set Budget"}
                </button>

                <button
                  type="button"
                  onClick={handleCloseForm}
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
        <h2 className="mb-5 text-xl font-bold text-gray-800">
          Your Budgets
        </h2>

        {budgets.length === 0 ? (
          <div className="rounded-xl bg-white p-6 text-gray-500 shadow-sm">
            No budgets added yet.
          </div>
        ) : (
          <div className="grid gap-6 md:grid-cols-2 lg:grid-cols-3">
            {budgets.map((budget) => {
              const remaining = budget.amount - budget.spent;

              const progress = Math.min(
                (budget.spent / budget.amount) * 100,
                100
              );

              const progressColor =
                progress >= 100
                  ? "bg-red-600"
                  : progress >= 80
                  ? "bg-yellow-500"
                  : "bg-blue-600";

              const alertStyle =
                budget.alertType === "danger"
                  ? "bg-red-100 text-red-700"
                  : budget.alertType === "warning"
                  ? "bg-yellow-100 text-yellow-700"
                  : "bg-green-100 text-green-700";

              return (
                <div
                  key={budget.id}
                  className="rounded-xl bg-white p-6 shadow-sm"
                >
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="text-lg font-bold text-gray-800">
                      {budget.category}
                    </h3>

                    <button
                      type="button"
                      onClick={() => handleEdit(budget)}
                      className="rounded-lg bg-blue-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-blue-700"
                    >
                      Edit
                    </button>
                  </div>

                  <p className="mt-4 text-sm text-gray-500">
                    Monthly Budget
                  </p>

                  <p className="text-2xl font-bold text-gray-800">
                    {formatMoney(budget.amount, currencyCode)}
                  </p>

                  <div className="mt-5 h-3 rounded-full bg-gray-200">
                    <div
                      className={`h-3 rounded-full ${progressColor}`}
                      style={{ width: `${progress}%` }}
                    />
                  </div>

                  <div className="mt-4 flex justify-between text-sm">
                    <span className="text-gray-500">
                      Spent: {formatMoney(budget.spent, currencyCode)}
                    </span>

                    <span
                      className={`font-medium ${
                        remaining < 0
                          ? "text-red-600"
                          : "text-green-600"
                      }`}
                    >
                      Remaining: {formatMoney(remaining, currencyCode)}
                    </span>
                  </div>

                  <p className="mt-2 text-xs text-gray-400">
                    {progress.toFixed(1)}% of budget used
                  </p>

                  <div className={`mt-4 rounded-lg p-3 text-sm font-medium ${alertStyle}`}>
                    {budget.alertMessage}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      <div className="mt-8">
        <DataTable
          title="Budgets Breakdown"
          data={budgets}
          columns={budgetColumns}
          searchPlaceholder="Search by category, period, or status..."
          searchFields={["category", "period", "alertMessage"]}
          filters={[
            {
              type: "select",
              key: "category",
              label: "Category",
              options: budgetCategoryOptions,
            },
            {
              type: "select",
              key: "alertType",
              label: "Status",
              options: [
                { label: "Within budget", value: "safe" },
                { label: "Warning (80%+)", value: "warning" },
                { label: "Over budget", value: "danger" },
              ],
            },
          ]}
          defaultSort={{ key: "category", direction: "asc" }}
          initialPageSize={10}
          emptyMessage="No matching budgets found."
        />
      </div>
    </div>
  );
}
