
"use client";

import { useState, useEffect, useMemo, useSyncExternalStore } from "react";
import Link from "next/link";
import DataTable from "./components/DataTable";
import DashboardNotifications from "./components/DashboardNotifications";
import { authFetch } from "./lib/auth";
import {
  formatMoney,
  getCurrencySnapshot,
  getServerCurrencySnapshot,
  subscribeCurrency,
} from "./lib/currency";
import {
  LineChart,
  Line,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
  PieChart,
  Pie,
  Cell,
  Legend,
} from "recharts";

export default function Home() {
  const today = new Date();
  const currentYear = today.getFullYear();
  const currentMonth = today.getMonth() + 1;

  const [month, setMonth] = useState(currentMonth);
  const [year, setYear] = useState(currentYear);
  const period = `${year}-${String(month).padStart(2, "0")}`;

  const monthNames = [
    "January", "February", "March", "April",
    "May", "June", "July", "August",
    "September", "October", "November", "December",
  ];
  const yearOptions = Array.from(
    new Set([currentYear - 1, currentYear, currentYear + 1, 2025, 2026, 2027])
  ).sort((a, b) => a - b);

  const [summary, setSummary] = useState({
    totalExpenses: 0,
    monthlyBudget: 0,
    remainingBudget: 0,
    highestCategory: "None",
    recentExpenses: [],
  });

  const [loading, setLoading] = useState(true);
  const [message, setMessage] = useState("");
  const [previousMonthExpenses, setPreviousMonthExpenses] = useState(0);
  const [spendingChange, setSpendingChange] = useState(0);
  const [monthlyTrends, setMonthlyTrends] = useState([]);
  const [categorySpending, setCategorySpending] = useState([]);
  const [monthlyBudgetsList, setMonthlyBudgetsList] = useState([]);
  const [dismissedIds, setDismissedIds] = useState([]);
  const [notificationsOpen, setNotificationsOpen] = useState(true);
  const currencyCode = useSyncExternalStore(
    subscribeCurrency,
    getCurrencySnapshot,
    getServerCurrencySnapshot
  );

  const fetchDashboardData = async () => {
    try {
      setLoading(true);
      setMessage("");

      const startDate = `${period}-01`;
      const lastDay = new Date(year, month, 0).getDate();
      const endDate = `${period}-${String(lastDay).padStart(2, "0")}`;

      // Fetch expenses, monthly budgets, and category spending concurrently
      const [expenseResponse, budgetResponse, spendingResponse] =
        await Promise.all([
          authFetch("/expenses"),
          authFetch(`/budgets?year=${year}&month=${month}`),
          authFetch(
            `/expenses/category-spending?start_date=${startDate}&end_date=${endDate}`
          ),
        ]);

      if (
        expenseResponse.status === 401 ||
        budgetResponse.status === 401 ||
        spendingResponse.status === 401
      ) {
        return;
      }

      const [expenseData, budgetData, spendingData] = await Promise.all([
        expenseResponse.json(),
        budgetResponse.json(),
        spendingResponse.json(),
      ]);

      if (!expenseResponse.ok || !expenseData.success) {
        throw new Error("Failed to fetch expenses.");
      }

      if (!budgetResponse.ok || !budgetData.success) {
        throw new Error("Failed to fetch budgets.");
      }

      if (!spendingResponse.ok || !spendingData.success) {
        throw new Error("Failed to fetch category spending.");
      }

      let expenses = expenseData.expenses || [];

      // MCP returns expenses as a JSON string
      if (typeof expenses === "string") {
        expenses = JSON.parse(expenses);
      }

      // Filter current month's expenses
      const monthlyExpenses = expenses.filter((expense) =>
        String(expense.date || "").startsWith(period)
      );

      const totalExpenses = monthlyExpenses.reduce(
        (total, expense) => total + Number(expense.amount || 0),
        0
      );

      // Calculate previous month's spending
      const previousDate = new Date(year, month - 2, 1);

      const previousPeriod = `${previousDate.getFullYear()}-${String(
        previousDate.getMonth() + 1
      ).padStart(2, "0")}`;

      const previousMonthData = expenses.filter((expense) =>
        String(expense.date || "").startsWith(previousPeriod)
      );

      const previousTotal = previousMonthData.reduce(
        (total, expense) => total + Number(expense.amount || 0),
        0
      );

      // Calculate spending percentage change
      const change =
        previousTotal > 0
          ? ((totalExpenses - previousTotal) / previousTotal) * 100
          : 0;

      setPreviousMonthExpenses(previousTotal);
      setSpendingChange(change);

      // Calculate last 6 months spending
      const trends = [];

      for (let i = 5; i >= 0; i--) {
        const date = new Date(year, month - 1 - i, 1);

        const trendYear = date.getFullYear();
        const trendMonth = date.getMonth() + 1;

        const trendPeriod = `${trendYear}-${String(trendMonth).padStart(2, "0")}`;

        const monthTotal = expenses
          .filter((expense) =>
            String(expense.date || "").startsWith(trendPeriod)
          )
          .reduce(
            (total, expense) => total + Number(expense.amount || 0),
            0
          );

        trends.push({
          month: date.toLocaleString("en-IN", { month: "short" }),
          spending: monthTotal,
        });
      }

      setMonthlyTrends(trends);

      const budgetText = budgetData.budgets || "";

      const budgetMatches = budgetText.matchAll(
        /Category: (.*?) \| Period: .*? \| Budget: ([\d.]+)/g
      );

      let monthlyBudget = 0;
      const parsedBudgets = [];

      for (const match of budgetMatches) {
        const budgetCat = match[1].trim();
        const budgetAmt = Number(match[2]);
        monthlyBudget += budgetAmt;
        parsedBudgets.push({ category: budgetCat, amount: budgetAmt });
      }

      const remainingBudget = monthlyBudget - totalExpenses;

      const report = spendingData.spending || "";

      const highestMatch = report.match(
        /Highest Spending Category:\s*(.+)/i
      );

      const highestCategory = highestMatch
        ? highestMatch[1].trim()
        : "None";

      // Extract category-wise spending (supports custom multi-word / symbol categories)
      const categoryData = [];

      report.split("\n").forEach((line) => {
        const match = line.match(
          /^(.+?):\s*([\d.]+)\s*\((\d+)\s+expenses?\)$/i
        );
        if (match) {
          categoryData.push({
            name: match[1].trim(),
            amount: Number(match[2]),
            count: Number(match[3]),
          });
        }
      });

      setCategorySpending(categoryData);
      setMonthlyBudgetsList(parsedBudgets);

      // Sort monthly expenses by date (newest first)
      const recentExpenses = [...monthlyExpenses].sort(
        (a, b) => new Date(b.date) - new Date(a.date)
      );

      setSummary({
        totalExpenses,
        monthlyBudget,
        remainingBudget,
        highestCategory,
        recentExpenses,
      });
    } catch (error) {
      console.error("Dashboard error:", error);
      setMessage(error.message || "Failed to load dashboard.");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchDashboardData();
  }, [month, year]);

  const notifications = useMemo(() => {
    const spendingMap = {};
    categorySpending.forEach((item) => {
      spendingMap[item.name.toLowerCase()] = item.amount;
    });

    const budgetedKeys = new Set();
    const list = [];

    monthlyBudgetsList.forEach((b) => {
      const key = b.category.toLowerCase();
      budgetedKeys.add(key);
      const spent = spendingMap[key] || 0;
      if (b.amount <= 0) return;

      const pct = (spent / b.amount) * 100;
      if (pct >= 100) {
        list.push({
          id: `over-${period}-${key}`,
          type: "danger",
          title: `Over Budget: ${b.category}`,
          message: `Spent ${formatMoney(spent, currencyCode)} of ${formatMoney(b.amount, currencyCode)} (${pct.toFixed(0)}% used — ${formatMoney(spent - b.amount, currencyCode)} over).`,
          actionLabel: "Adjust Budget",
          actionHref: "/budgets",
        });
      } else if (pct >= 80) {
        list.push({
          id: `warn-${period}-${key}`,
          type: "warning",
          title: `Budget Warning: ${b.category}`,
          message: `${pct.toFixed(0)}% of your ${b.category} budget used (${formatMoney(b.amount - spent, currencyCode)} remaining).`,
          actionLabel: "View Budgets",
          actionHref: "/budgets",
        });
      }
    });

    if (summary.monthlyBudget > 0 && summary.totalExpenses > summary.monthlyBudget) {
      list.push({
        id: `overall-over-${period}`,
        type: "danger",
        title: "Total Monthly Budget Exceeded",
        message: `Total spending (${formatMoney(summary.totalExpenses, currencyCode)}) exceeded your ${formatMoney(summary.monthlyBudget, currencyCode)} monthly budget by ${formatMoney(summary.totalExpenses - summary.monthlyBudget, currencyCode)}.`,
        actionLabel: "View Reports",
        actionHref: "/reports",
      });
    }

    if (previousMonthExpenses > 0 && spendingChange >= 20) {
      list.push({
        id: `spike-${period}`,
        type: "warning",
        title: "Spending Spike Detected",
        message: `Spending is up +${spendingChange.toFixed(1)}% compared to last month (${formatMoney(previousMonthExpenses, currencyCode)}).`,
        actionLabel: "View Reports",
        actionHref: "/reports",
      });
    }

    categorySpending
      .filter((item) => !budgetedKeys.has(item.name.toLowerCase()))
      .slice(0, 2)
      .forEach((item) => {
        list.push({
          id: `unbudgeted-${period}-${item.name.toLowerCase()}`,
          type: "info",
          title: `No Budget Set for ${item.name}`,
          message: `${formatMoney(item.amount, currencyCode)} spent across ${item.count} ${item.count === 1 ? "expense" : "expenses"} with no monthly limit.`,
          actionLabel: "Set Budget",
          actionHref: "/budgets",
        });
      });

    const severityOrder = { danger: 0, warning: 1, info: 2 };
    list.sort((a, b) => (severityOrder[a.type] ?? 9) - (severityOrder[b.type] ?? 9));
    return list;
  }, [
    categorySpending,
    monthlyBudgetsList,
    period,
    currencyCode,
    summary.monthlyBudget,
    summary.totalExpenses,
    previousMonthExpenses,
    spendingChange,
  ]);

  const dashboardCategoryOptions = useMemo(() => {
    return Array.from(
      new Set(summary.recentExpenses.map((e) => e.category).filter(Boolean))
    );
  }, [summary.recentExpenses]);

  const dashboardWalletOptions = useMemo(() => {
    return Array.from(
      new Set(
        summary.recentExpenses
          .map((e) => e.payment_method || "Cash")
          .filter(Boolean)
      )
    );
  }, [summary.recentExpenses]);

  const walletSpending = useMemo(() => {
    const map = new Map();
    for (const exp of summary.recentExpenses) {
      const method = exp.payment_method || "Cash";
      const prev = map.get(method) || { name: method, amount: 0, count: 0 };
      prev.amount += Number(exp.amount || 0);
      prev.count += 1;
      map.set(method, prev);
    }
    return Array.from(map.values()).sort((a, b) => b.amount - a.amount);
  }, [summary.recentExpenses]);

  const topMerchants = useMemo(() => {
    const map = new Map();
    for (const exp of summary.recentExpenses) {
      const name = String(exp.title || "").trim();
      if (!name) continue;
      const key = name.toLowerCase();
      const prev = map.get(key) || {
        name,
        amount: 0,
        count: 0,
        category: exp.category || "Other",
      };
      prev.amount += Number(exp.amount || 0);
      prev.count += 1;
      map.set(key, prev);
    }
    return Array.from(map.values())
      .sort((a, b) => b.amount - a.amount || b.count - a.count)
      .slice(0, 5);
  }, [summary.recentExpenses]);

  const dashboardExpenseColumns = [
    {
      key: "title",
      label: "Title",
      render: (expense) => (
        <span className="font-medium text-gray-800">{expense.title}</span>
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
      key: "amount",
      label: "Amount",
      sortValue: (expense) => Number(expense.amount),
      render: (expense) => (
        <span className="font-medium text-gray-800">
          {formatMoney(expense.amount, currencyCode)}
        </span>
      ),
    },
  ];

  return (
    <div className="min-h-screen bg-gray-100">
      <main className="p-4 sm:p-6 lg:p-8">
        <div className="mb-6 flex flex-col gap-4 sm:mb-8 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h2 className="text-2xl font-bold text-gray-800 sm:text-3xl">
              Dashboard
            </h2>

            <p className="mt-1 text-sm text-gray-500 sm:mt-2 sm:text-base">
              Welcome to your AI Expense Tracker.
            </p>

            <p className="mt-1 text-xs text-gray-400 sm:text-sm">
              Monthly Overview: {monthNames[month - 1]} {year} ({period})
            </p>
          </div>

          <div className="grid w-full grid-cols-2 gap-2 rounded-xl bg-white p-3 shadow-sm sm:flex sm:w-auto sm:flex-wrap sm:items-center sm:gap-3">
            <select
              aria-label="Select Month"
              value={month}
              onChange={(e) => setMonth(Number(e.target.value))}
              className="w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm text-gray-700 outline-none focus:border-blue-500 sm:w-auto"
            >
              {monthNames.map((name, index) => (
                <option key={name} value={index + 1}>
                  {name}
                </option>
              ))}
            </select>

            <select
              aria-label="Select Year"
              value={year}
              onChange={(e) => setYear(Number(e.target.value))}
              className="w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm text-gray-700 outline-none focus:border-blue-500 sm:w-auto"
            >
              {yearOptions.map((y) => (
                <option key={y} value={y}>
                  {y}
                </option>
              ))}
            </select>

            {(month !== currentMonth || year !== currentYear) && (
              <button
                type="button"
                onClick={() => {
                  setMonth(currentMonth);
                  setYear(currentYear);
                }}
                className="col-span-2 rounded-lg bg-blue-50 px-3 py-2 text-sm font-medium text-blue-600 hover:bg-blue-100 sm:col-span-1"
              >
                Current Month
              </button>
            )}
          </div>
        </div>

        {loading ? (
          <div className="rounded-xl bg-white p-5 text-gray-500 shadow-sm sm:p-6">
            Loading dashboard data...
          </div>
        ) : (
          <>
            {message && (
              <p className="mb-5 rounded-lg bg-red-100 p-3 text-sm text-red-700">
                {message}
              </p>
            )}

            <DashboardNotifications
              notifications={notifications}
              dismissedIds={dismissedIds}
              onDismiss={(id) =>
                setDismissedIds((prev) =>
                  prev.includes(id) ? prev : [...prev, id]
                )
              }
              onClearAll={() =>
                setDismissedIds(notifications.map((n) => n.id))
              }
              onRestoreAll={() => setDismissedIds([])}
              isOpen={notificationsOpen}
              onToggleOpen={() => setNotificationsOpen((prev) => !prev)}
            />

            {/* Summary Cards */}
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 sm:gap-6 lg:grid-cols-4">
              <div className="rounded-xl bg-white p-5 shadow-sm sm:p-6">
                <p className="text-sm text-gray-500 sm:text-base">Total Expenses</p>

                <h3 className="mt-2 text-2xl font-bold text-gray-800 sm:mt-3 sm:text-3xl">
                  {formatMoney(summary.totalExpenses, currencyCode)}
                </h3>
              </div>

              <div className="rounded-xl bg-white p-5 shadow-sm sm:p-6">
                <p className="text-sm text-gray-500 sm:text-base">Monthly Budget</p>

                <h3 className="mt-2 text-2xl font-bold text-gray-800 sm:mt-3 sm:text-3xl">
                  {formatMoney(summary.monthlyBudget, currencyCode)}
                </h3>
              </div>

              <div className="rounded-xl bg-white p-5 shadow-sm sm:p-6">
                <p className="text-sm text-gray-500 sm:text-base">Remaining Budget</p>

                <h3
                  className={`mt-2 text-2xl font-bold sm:mt-3 sm:text-3xl ${summary.remainingBudget < 0
                    ? "text-red-600"
                    : "text-green-600"
                    }`}
                >
                  {formatMoney(summary.remainingBudget, currencyCode)}
                </h3>
              </div>

              <div className="rounded-xl bg-white p-5 shadow-sm sm:p-6">
                <p className="text-sm text-gray-500 sm:text-base">
                  Highest Spending Category
                </p>

                <h3 className="mt-2 text-xl font-bold text-gray-800 sm:mt-3 sm:text-2xl">
                  {summary.highestCategory}
                </h3>
              </div>
            </div>



            {/* Monthly Spending Comparison */}
            <div className="mt-6 rounded-xl bg-white p-5 shadow-sm sm:mt-8 sm:p-6">
              <p className="text-gray-500">Spending Comparison</p>

              <h3
                className={`mt-3 text-2xl font-bold ${spendingChange > 0
                  ? "text-red-600"
                  : spendingChange < 0
                    ? "text-green-600"
                    : "text-gray-800"
                  }`}
              >
                {previousMonthExpenses > 0
                  ? `${spendingChange > 0 ? "+" : ""}${spendingChange.toFixed(1)}%`
                  : "N/A"}
              </h3>

              <p className="mt-2 text-sm text-gray-500">
                Compared to previous month
              </p>

              <p className="mt-1 text-sm text-gray-500">
                Previous: {formatMoney(previousMonthExpenses, currencyCode)}
              </p>

              <p className="mt-1 text-sm text-gray-500">
                {spendingChange > 0
                  ? "Spending increased"
                  : spendingChange < 0
                    ? "Spending decreased"
                    : "No change"}
              </p>
            </div>

            {/* Monthly Expenses Data Table */}
            <div className="mt-8">
              <DataTable
                title="Monthly Expenses"
                headerRight={
                  <Link
                    href="/expenses"
                    className="text-sm font-medium text-blue-600 hover:text-blue-700"
                  >
                    View All
                  </Link>
                }
                data={summary.recentExpenses}
                columns={dashboardExpenseColumns}
                searchPlaceholder="Search monthly expenses..."
                searchFields={["title", "category", "payment_method", "date"]}
                filters={[
                  {
                    type: "select",
                    key: "category",
                    label: "Category",
                    options: dashboardCategoryOptions,
                  },
                  {
                    type: "select",
                    key: "payment_method",
                    label: "Wallet",
                    options: dashboardWalletOptions,
                    filterFn: (row, value) => (row.payment_method || "Cash") === value,
                  },
                  { type: "dateRange", key: "date", dateKey: "date" },
                ]}
                defaultSort={{ key: "date", direction: "desc" }}
                initialPageSize={5}
                emptyMessage="No expenses found for this month."
              />
            </div>

            {/* Category-Wise Expense Chart */}
            <div className="mt-6 rounded-xl bg-white p-4 shadow-sm sm:mt-8 sm:p-6">
              <h3 className="mb-4 text-lg font-bold text-gray-800 sm:mb-6 sm:text-xl">
                Category-Wise Spending
              </h3>

              {categorySpending.length === 0 ? (
                <p className="text-gray-500">
                  No category spending data available.
                </p>
              ) : (
                <div className="flex flex-col items-center">
                  <div className="h-64 w-full sm:h-80">
                    <ResponsiveContainer width="100%" height="100%">
                      <PieChart>
                        <Pie
                          data={categorySpending}
                          dataKey="amount"
                          nameKey="name"
                          cx="50%"
                          cy="50%"
                          outerRadius="70%"
                          label={({ name, percent }) =>
                            `${name} ${(percent * 100).toFixed(0)}%`
                          }
                        >
                          {categorySpending.map((entry, index) => (
                            <Cell
                              key={`category-${index}`}
                              fill={[
                                "#2563EB",
                                "#16A34A",
                                "#F59E0B",
                                "#DC2626",
                                "#9333EA",
                                "#0891B2",
                                "#EA580C",
                                "#64748B",
                              ][index % 8]}
                            />
                          ))}
                        </Pie>

                        <Tooltip
                          formatter={(value) => [
                            formatMoney(value, currencyCode),
                            "Amount",
                          ]}
                        />

                        <Legend />
                      </PieChart>
                    </ResponsiveContainer>
                  </div>
                </div>
              )}
            </div>

            {/* Payment Method / Wallet Breakdown */}
            <div className="mt-6 rounded-xl bg-white p-4 shadow-sm sm:mt-8 sm:p-6">
              <div className="mb-4 flex flex-wrap items-center justify-between gap-2 sm:mb-6">
                <h3 className="text-lg font-bold text-gray-800 sm:text-xl">
                  Spending by Payment Method
                </h3>
                <span className="text-xs text-gray-500">
                  {walletSpending.length} active{" "}
                  {walletSpending.length === 1 ? "wallet" : "wallets"}
                </span>
              </div>

              {walletSpending.length === 0 ? (
                <p className="text-gray-500">
                  No payment method data available for this month.
                </p>
              ) : (
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
                  {walletSpending.map((wallet) => {
                    const pct =
                      summary.totalExpenses > 0
                        ? (wallet.amount / summary.totalExpenses) * 100
                        : 0;
                    return (
                      <div
                        key={wallet.name}
                        className="rounded-lg border border-gray-200 bg-gray-50/70 p-4"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-semibold text-gray-800">
                            {wallet.name}
                          </span>
                          <span className="text-sm font-bold text-purple-700">
                            {formatMoney(wallet.amount, currencyCode)}
                          </span>
                        </div>
                        <div className="mt-2 h-2 w-full rounded-full bg-gray-200">
                          <div
                            className="h-2 rounded-full bg-purple-600"
                            style={{ width: `${Math.min(100, pct)}%` }}
                          />
                        </div>
                        <p className="mt-1.5 text-xs text-gray-500">
                          {pct.toFixed(1)}% of monthly spend · {wallet.count}{" "}
                          {wallet.count === 1 ? "tx" : "txs"}
                        </p>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Top Merchants & Spending Rhythm */}
            <div className="mt-6 rounded-xl bg-white p-4 shadow-sm sm:mt-8 sm:p-6">
              <div className="mb-4 flex flex-wrap items-center justify-between gap-2 sm:mb-5">
                <div>
                  <h3 className="text-lg font-bold text-gray-800 sm:text-xl">
                    Top Merchants This Month
                  </h3>
                  <p className="text-xs text-gray-500">
                    Most frequent and highest-spend expense titles
                  </p>
                </div>
                <Link
                  href="/reports"
                  className="text-xs font-semibold text-blue-600 hover:underline sm:text-sm"
                >
                  Open Calendar Heatmap →
                </Link>
              </div>

              {topMerchants.length === 0 ? (
                <p className="text-gray-500">
                  No merchant data recorded for this month yet.
                </p>
              ) : (
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-5">
                  {topMerchants.map((merchant, idx) => (
                    <div
                      key={merchant.name}
                      className="rounded-lg border border-gray-200 bg-gray-50/70 p-3.5"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-semibold text-gray-400">
                          #{idx + 1}
                        </span>
                        <span className="rounded-full bg-blue-50 px-2 py-0.5 text-[11px] font-medium text-blue-700">
                          {merchant.count}x
                        </span>
                      </div>
                      <p className="mt-1.5 truncate font-semibold text-gray-800">
                        {merchant.name}
                      </p>
                      <p className="mt-1 text-sm font-bold text-blue-600">
                        {formatMoney(merchant.amount, currencyCode)}
                      </p>
                      <p className="mt-0.5 truncate text-[11px] text-gray-500">
                        {merchant.category}
                      </p>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Monthly Spending Trend */}
            <div className="mt-6 rounded-xl bg-white p-4 shadow-sm sm:mt-8 sm:p-6">
              <h3 className="mb-4 text-lg font-bold text-gray-800 sm:mb-6 sm:text-xl">
                Monthly Spending Trend
              </h3>

              <div className="h-64 sm:h-80">
                <ResponsiveContainer width="100%" height="100%">
                  <LineChart
                    data={monthlyTrends}
                    margin={{ top: 10, right: 12, left: -10, bottom: 10 }}
                  >
                    <CartesianGrid strokeDasharray="3 3" />

                    <XAxis dataKey="month" />

                    <YAxis />

                    <Tooltip
                      formatter={(value) => [
                        formatMoney(value, currencyCode),
                        "Spending",
                      ]}
                    />

                    <Line
                      type="monotone"
                      dataKey="spending"
                      stroke="#2563EB"
                      strokeWidth={3}
                      dot={{ r: 5 }}
                      activeDot={{ r: 7 }}
                    />
                  </LineChart>
                </ResponsiveContainer>
              </div>
            </div>

            {/* AI Assistant */}
            <div className="mt-6 rounded-xl bg-white p-5 shadow-sm sm:mt-8 sm:p-6">
              <h3 className="text-lg font-bold text-gray-800 sm:text-xl">
                AI Expense Assistant
              </h3>

              <p className="mt-2 text-sm text-gray-500 sm:text-base">
                Ask Gemini AI about your expenses and spending habits.
              </p>

              <Link
                href="/assistant"
                className="mt-4 inline-block w-full rounded-lg bg-blue-600 px-5 py-3 text-center text-white hover:bg-blue-700 sm:mt-5 sm:w-auto"
              >
                Start Chatting
              </Link>
            </div>
          </>
        )}
      </main>
    </div>
  );
}
