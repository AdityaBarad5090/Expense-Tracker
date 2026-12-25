
"use client";

import { useState, useEffect, useMemo, useSyncExternalStore } from "react";
import DataTable from "../components/DataTable";
import SpendingHeatmap from "../components/SpendingHeatmap";
import { authFetch } from "../lib/auth";
import { useToast } from "../components/ToastProvider";
import {
  formatMoney,
  formatMoneyPdf,
  getCurrencySnapshot,
  getServerCurrencySnapshot,
  subscribeCurrency,
} from "../lib/currency";
import jsPDF from "jspdf";
import autoTable from "jspdf-autotable";
import * as XLSX from "xlsx";
import {
  PieChart,
  Pie,
  Cell,
  Tooltip,
  Legend,
  ResponsiveContainer,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  LineChart,
  Line,
  Dot,
} from "recharts";

export default function Reports() {
  const today = new Date();

  const [month, setMonth] = useState(String(today.getMonth() + 1));
  const [year, setYear] = useState(String(today.getFullYear()));

  const [categories, setCategories] = useState([]);
  const [monthlyExpenses, setMonthlyExpenses] = useState([]);
  const [dailyTrends, setDailyTrends] = useState([]);
  const [analytics, setAnalytics] = useState(null);
  const [total, setTotal] = useState(0);
  const [highestCategory, setHighestCategory] = useState("None");
  const [loading, setLoading] = useState(false);
  const [sendingDigest, setSendingDigest] = useState(false);
  const [message, setMessage] = useState("");
  const toast = useToast();
  const currencyCode = useSyncExternalStore(
    subscribeCurrency,
    getCurrencySnapshot,
    getServerCurrencySnapshot
  );

  const monthNames = [
    "January", "February", "March", "April",
    "May", "June", "July", "August",
    "September", "October", "November", "December",
  ];

  const chartColors = [
    "#3B82F6",
    "#22C55E",
    "#A855F7",
    "#F97316",
    "#EC4899",
    "#EAB308",
    "#6366F1",
  ];

  const colors = [
    "bg-blue-500",
    "bg-green-500",
    "bg-purple-500",
    "bg-orange-500",
    "bg-pink-500",
    "bg-yellow-500",
    "bg-indigo-500",
  ];

  const fetchReport = async () => {
    try {
      setLoading(true);
      setMessage("");

      const startDate = `${year}-${String(month).padStart(2, "0")}-01`;
      const lastDay = new Date(Number(year), Number(month), 0).getDate();
      const endDate = `${year}-${String(month).padStart(2, "0")}-${String(lastDay).padStart(2, "0")}`;

      const [response, expensesResponse, analyticsResponse] = await Promise.all([
        authFetch(
          `/expenses/category-spending?start_date=${startDate}&end_date=${endDate}`
        ),
        authFetch("/expenses"),
        authFetch(`/expenses/analytics?year=${year}&month=${month}`),
      ]);

      if (
        response.status === 401 ||
        expensesResponse.status === 401 ||
        analyticsResponse.status === 401
      ) {
        return;
      }

      const [data, expensesData, analyticsData] = await Promise.all([
        response.json(),
        expensesResponse.json(),
        analyticsResponse.json(),
      ]);

      if (analyticsResponse.ok && analyticsData.success) {
        setAnalytics(analyticsData.analytics || null);
      } else {
        setAnalytics(null);
      }

      if (!response.ok || !data.success) {
        throw new Error(data.message || "Failed to fetch report.");
      }

      const reportText = data.spending || "";
      const parsedCategories = [];

      reportText.split("\n").forEach((line) => {
        const match = line.match(
          /^(.+?):\s*([\d.]+)\s*\((\d+)\s+expenses?\)$/i
        );

        if (match) {
          parsedCategories.push({
            name: match[1].trim(),
            amount: Number(match[2]),
            count: Number(match[3]),
          });
        }
      });

      const totalMatch = reportText.match(
        /Total Spending:\s*([\d.]+)/i
      );

      const highestMatch = reportText.match(
        /Highest Spending Category:\s*(.+)/i
      );

      parsedCategories.sort((a, b) => b.amount - a.amount);

      setCategories(parsedCategories);
      setTotal(totalMatch ? Number(totalMatch[1]) : 0);
      setHighestCategory(
        highestMatch ? highestMatch[1].trim() : "None"
      );

      if (expensesResponse.ok && expensesData.success) {
  const expenseList =
    typeof expensesData.expenses === "string"
      ? JSON.parse(expensesData.expenses)
      : expensesData.expenses;

  const selectedMonth = `${year}-${String(month).padStart(2, "0")}`;

  const filteredMonthExpenses = expenseList.filter((expense) =>
    expense.date?.startsWith(selectedMonth)
  );

  setMonthlyExpenses(filteredMonthExpenses);

  const dailyTotals = {};

  filteredMonthExpenses.forEach((expense) => {
      const date = expense.date;

      dailyTotals[date] =
        (dailyTotals[date] || 0) + Number(expense.amount);
    });

  const trendData = Object.entries(dailyTotals)
    .sort(([dateA], [dateB]) => dateA.localeCompare(dateB))
    .map(([date, amount]) => ({
      date: date.slice(8),
      amount,
    }));

  setDailyTrends(trendData);
}
    } catch (error) {
      console.error("Report error:", error);
      setMessage(error.message);
      setCategories([]);
      setTotal(0);
      setHighestCategory("None");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchReport();
  }, [month, year]);

  // Export report as PDF
const exportPDF = () => {
  const doc = new jsPDF();

  doc.setFontSize(18);
  doc.text("Expense Report", 14, 20);

  doc.setFontSize(12);
  doc.text(
    `Period: ${monthNames[Number(month) - 1]} ${year}`,
    14,
    30
  );

  doc.text(`Total Spending: ${formatMoneyPdf(total, currencyCode)}`, 14, 40);
  doc.text(`Highest Category: ${highestCategory}`, 14, 50);

  autoTable(doc, {
    startY: 60,
    head: [["Category", "Amount", "Expenses"]],
    body: categories.map((item) => [
      item.name,
      formatMoneyPdf(item.amount, currencyCode),
      item.count,
    ]),
  });

  doc.save(`Expense-Report-${year}-${month}.pdf`);
  toast.success("PDF report downloaded!");
};

// Export report as Excel
const exportExcel = () => {
  const reportData = categories.map((item) => ({
    Category: item.name,
    Amount: item.amount,
    Expenses: item.count,
  }));

  const worksheet = XLSX.utils.json_to_sheet(reportData);

  XLSX.utils.sheet_add_aoa(
    worksheet,
    [
      ["Expense Report"],
      [`Period: ${monthNames[Number(month) - 1]} ${year}`],
      [`Total Spending: ${total}`],
      [`Highest Category: ${highestCategory}`],
      [],
    ],
    { origin: "A1" }
  );

  const workbook = XLSX.utils.book_new();

  XLSX.utils.book_append_sheet(
    workbook,
    worksheet,
    "Expense Report"
  );

  XLSX.writeFile(
    workbook,
    `Expense-Report-${year}-${month}.xlsx`
  );
  toast.success("Excel report downloaded!");
};

const handleEmailDigest = async () => {
  setSendingDigest(true);
  try {
    const response = await authFetch("/reports/email-digest", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        year: Number(year),
        month: Number(month),
      }),
    });
    if (response.status === 401) return;

    const data = await response.json();
    if (!response.ok || !data.success) {
      throw new Error(data.message || "Failed to send monthly digest email.");
    }

    toast.success(data.message || "Monthly spending digest emailed!");
  } catch (err) {
    toast.error(err.message || "Could not send monthly digest email.");
  } finally {
    setSendingDigest(false);
  }
};

  const reportCategoryOptions = useMemo(() => {
    return Array.from(
      new Set(monthlyExpenses.map((e) => e.category).filter(Boolean))
    );
  }, [monthlyExpenses]);

  const reportWalletOptions = useMemo(() => {
    return Array.from(
      new Set(monthlyExpenses.map((e) => e.payment_method || "Cash").filter(Boolean))
    );
  }, [monthlyExpenses]);

  const walletBreakdown = useMemo(() => {
    const map = new Map();
    for (const exp of monthlyExpenses) {
      const method = exp.payment_method || "Cash";
      const prev = map.get(method) || { name: method, amount: 0, count: 0 };
      prev.amount += Number(exp.amount || 0);
      prev.count += 1;
      map.set(method, prev);
    }
    return Array.from(map.values()).sort((a, b) => b.amount - a.amount);
  }, [monthlyExpenses]);

  const merchantColumns = [
    {
      key: "name",
      label: "Merchant / Title",
      render: (item) => (
        <span className="font-medium text-gray-800">{item.name}</span>
      ),
    },
    {
      key: "count",
      label: "Visits",
      sortValue: (item) => Number(item.count),
    },
    {
      key: "avg_amount",
      label: "Avg Spend",
      sortValue: (item) => Number(item.avg_amount),
      render: (item) => formatMoney(item.avg_amount, currencyCode),
    },
    {
      key: "top_category",
      label: "Category",
      render: (item) => (
        <span className="inline-block rounded-full bg-blue-50 px-2.5 py-0.5 text-xs font-medium text-blue-700">
          {item.top_category}
        </span>
      ),
    },
    {
      key: "top_wallet",
      label: "Top Wallet",
      render: (item) => (
        <span className="inline-block rounded-full bg-purple-50 px-2.5 py-0.5 text-xs font-medium text-purple-700">
          {item.top_wallet}
        </span>
      ),
    },
    {
      key: "total_amount",
      label: "Total Spent",
      sortValue: (item) => Number(item.total_amount),
      render: (item) => (
        <span className="font-semibold text-gray-800">
          {formatMoney(item.total_amount, currencyCode)}
        </span>
      ),
    },
  ];

  const categoryTableColumns = [
    {
      key: "name",
      label: "Category",
      render: (item) => (
        <span className="font-medium text-gray-800">{item.name}</span>
      ),
    },
    {
      key: "count",
      label: "Expenses",
      sortValue: (item) => Number(item.count),
    },
    {
      key: "amount",
      label: "Total Amount",
      sortValue: (item) => Number(item.amount),
      render: (item) => (
        <span className="font-medium text-gray-800">
          {formatMoney(item.amount, currencyCode)}
        </span>
      ),
    },
    {
      key: "share",
      label: "Share %",
      sortValue: (item) => (total > 0 ? (item.amount / total) * 100 : 0),
      render: (item) => {
        const pct = total > 0 ? (item.amount / total) * 100 : 0;
        return `${pct.toFixed(1)}%`;
      },
    },
  ];

  const reportTransactionColumns = [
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
    <div className="min-h-screen bg-gray-100 p-4 sm:p-6 lg:p-8">
      <h1 className="text-2xl font-bold text-gray-800 sm:text-3xl">
        Expense Reports
      </h1>

      <p className="mt-1 text-sm text-gray-500 sm:mt-2 sm:text-base">
        Analyze your spending and financial activity.
      </p>

      {/* Filters and Export Buttons */}
      <div className="mt-6 flex flex-col gap-4 rounded-xl bg-white p-4 shadow-sm sm:mt-8 sm:flex-row sm:items-center sm:justify-between sm:p-6">
        <div className="grid grid-cols-2 gap-3 sm:flex sm:flex-wrap sm:gap-4">
          <select
            value={month}
            onChange={(e) => setMonth(e.target.value)}
            className="w-full rounded-lg border border-gray-300 p-2.5 text-sm sm:w-auto sm:p-3 sm:text-base"
          >
            {monthNames.map((item, index) => (
              <option key={item} value={String(index + 1)}>
                {item}
              </option>
            ))}
          </select>

          <select
            value={year}
            onChange={(e) => setYear(e.target.value)}
            className="w-full rounded-lg border border-gray-300 p-2.5 text-sm sm:w-auto sm:p-3 sm:text-base"
          >
            <option value="2025">2025</option>
            <option value="2026">2026</option>
            <option value="2027">2027</option>
          </select>
        </div>

        <div className="grid grid-cols-1 gap-3 sm:flex sm:flex-wrap">
          <button
            type="button"
            onClick={handleEmailDigest}
            disabled={loading || sendingDigest}
            className="rounded-lg bg-blue-600 px-4 py-2.5 text-sm font-medium text-white hover:bg-blue-700 disabled:opacity-50 sm:px-5 sm:py-3 sm:text-base"
          >
            {sendingDigest ? "Sending Email..." : "📧 Email Monthly Summary"}
          </button>

          <button
            onClick={exportPDF}
            disabled={loading || categories.length === 0}
            className="rounded-lg bg-red-600 px-4 py-2.5 text-sm font-medium text-white hover:bg-red-700 disabled:opacity-50 sm:px-5 sm:py-3 sm:text-base"
          >
            Download PDF
          </button>

          <button
            onClick={exportExcel}
            disabled={loading || categories.length === 0}
            className="rounded-lg bg-green-600 px-4 py-2.5 text-sm font-medium text-white hover:bg-green-700 disabled:opacity-50 sm:px-5 sm:py-3 sm:text-base"
          >
            Download Excel
          </button>
        </div>
      </div>


      {loading ? (
        <div className="mt-6 rounded-xl bg-white p-5 text-gray-500 shadow-sm sm:mt-8 sm:p-6">
          Loading expense report...
        </div>
      ) : (
        <>
          {message && (
            <p className="mt-6 rounded-lg bg-red-100 p-3 text-sm text-red-700">
              {message}
            </p>
          )}

          {/* Summary */}
          <div className="mt-6 grid gap-4 sm:mt-8 sm:gap-6 md:grid-cols-3">
            <div className="rounded-xl bg-white p-5 shadow-sm sm:p-6">
              <p className="text-sm text-gray-500 sm:text-base">Total Spending</p>
              <h2 className="mt-2 text-2xl font-bold text-gray-800 sm:mt-3 sm:text-3xl">
                {formatMoney(total, currencyCode)}
              </h2>
              <p className="mt-2 text-sm text-gray-500">
                {monthNames[Number(month) - 1]} {year}
              </p>
            </div>

            <div className="rounded-xl bg-white p-5 shadow-sm sm:p-6">
              <p className="text-sm text-gray-500 sm:text-base">Expense Categories</p>
              <h2 className="mt-2 text-2xl font-bold text-gray-800 sm:mt-3 sm:text-3xl">
                {categories.length}
              </h2>
              <p className="mt-2 text-sm text-gray-500">
                Categories with spending
              </p>
            </div>

            <div className="rounded-xl bg-white p-5 shadow-sm sm:p-6">
              <p className="text-sm text-gray-500 sm:text-base">
                Highest Spending Category
              </p>
              <h2 className="mt-2 text-xl font-bold text-gray-800 sm:mt-3 sm:text-2xl">
                {highestCategory}
              </h2>
              <p className="mt-2 text-sm text-gray-500">
                Top spending category
              </p>
            </div>
          </div>

          {/* Charts */}
          {categories.length > 0 && (
            <div className="mt-6 grid gap-6 sm:mt-8 lg:grid-cols-2">
              {/* Pie Chart */}
              <div className="rounded-xl bg-white p-4 shadow-sm sm:p-6">
                <h2 className="mb-4 text-lg font-bold text-gray-800 sm:mb-6 sm:text-xl">
                  Category-wise Spending Distribution
                </h2>

                <div className="h-64 sm:h-80">
                  <ResponsiveContainer width="100%" height="100%">
                    <PieChart>
                      <Pie
                        data={categories}
                        dataKey="amount"
                        nameKey="name"
                        cx="50%"
                        cy="50%"
                        outerRadius="70%"
                        label={({ name, percent }) =>
                          `${name} ${(percent * 100).toFixed(1)}%`
                        }
                      >
                        {categories.map((category, index) => (
                          <Cell
                            key={category.name}
                            fill={chartColors[index % chartColors.length]}
                          />
                        ))}
                      </Pie>
                      <Tooltip
                        formatter={(value) => [
                          formatMoney(value, currencyCode),
                          "Spending",
                        ]}
                      />
                      <Legend />
                    </PieChart>
                  </ResponsiveContainer>
                </div>
              </div>

              {/* Bar Chart */}
              <div className="rounded-xl bg-white p-4 shadow-sm sm:p-6">
                <h2 className="mb-4 text-lg font-bold text-gray-800 sm:mb-6 sm:text-xl">
                  Category Spending Comparison
                </h2>

                <div className="h-64 sm:h-80">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart
                      data={categories}
                      margin={{ top: 10, right: 12, left: -10, bottom: 10 }}
                    >
                      <CartesianGrid strokeDasharray="3 3" />
                      <XAxis dataKey="name" />
                      <YAxis />
                      <Tooltip
                        formatter={(value) => [
                          formatMoney(value, currencyCode),
                          "Spending",
                        ]}
                      />
                      <Bar
                        dataKey="amount"
                        fill="#3B82F6"
                        radius={[6, 6, 0, 0]}
                      />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              </div>
            </div>
          )}

{/* Daily Expense Trends */}
<div className="mt-6 rounded-xl bg-white p-4 shadow-sm sm:mt-8 sm:p-6">
  <h2 className="mb-4 text-lg font-bold text-gray-800 sm:mb-6 sm:text-xl">
    Daily Expense Trends
  </h2>

  {dailyTrends.length === 0 ? (
    <p className="text-gray-500">
      No daily expense data available for this month.
    </p>
  ) : (
    <div className="h-64 sm:h-80">
      <ResponsiveContainer width="100%" height="100%">
        <LineChart
          data={dailyTrends}
          margin={{ top: 10, right: 12, left: -10, bottom: 10 }}
        >
          <CartesianGrid strokeDasharray="3 3" />
          <XAxis
            dataKey="date"
            label={{
              value: "Day of Month",
              position: "insideBottom",
              offset: -5,
            }}
          />
          <YAxis />
          <Tooltip
            formatter={(value) => [
              formatMoney(value, currencyCode),
              "Daily Spending",
            ]}
          />
          <Line
            type="monotone"
            dataKey="amount"
            stroke="#8B5CF6"
            strokeWidth={3}
            dot={{ r: 5 }}
            activeDot={{ r: 7 }}
          />
        </LineChart>
      </ResponsiveContainer>
    </div>
  )}
</div>
          {/* Payment Method / Wallet Breakdown */}
          {walletBreakdown.length > 0 && (
            <div className="mt-6 rounded-xl bg-white p-4 shadow-sm sm:mt-8 sm:p-6">
              <h2 className="mb-4 text-lg font-bold text-gray-800 sm:mb-6 sm:text-xl">
                Payment Method / Wallet Breakdown
              </h2>

              <div className="grid gap-6 lg:grid-cols-2">
                <div className="h-64 sm:h-72">
                  <ResponsiveContainer width="100%" height="100%">
                    <PieChart>
                      <Pie
                        data={walletBreakdown}
                        dataKey="amount"
                        nameKey="name"
                        cx="50%"
                        cy="50%"
                        outerRadius="70%"
                        label={({ name, percent }) =>
                          `${name} ${(percent * 100).toFixed(1)}%`
                        }
                      >
                        {walletBreakdown.map((wallet, index) => (
                          <Cell
                            key={wallet.name}
                            fill={chartColors[index % chartColors.length]}
                          />
                        ))}
                      </Pie>
                      <Tooltip
                        formatter={(value) => [
                          formatMoney(value, currencyCode),
                          "Spending",
                        ]}
                      />
                      <Legend />
                    </PieChart>
                  </ResponsiveContainer>
                </div>

                <div className="space-y-4 self-center">
                  {walletBreakdown.map((wallet, index) => {
                    const pct = total > 0 ? (wallet.amount / total) * 100 : 0;
                    return (
                      <div key={wallet.name}>
                        <div className="mb-1.5 flex justify-between gap-3 text-sm">
                          <span className="font-medium text-gray-700">
                            {wallet.name} ({wallet.count}{" "}
                            {wallet.count === 1 ? "tx" : "txs"})
                          </span>
                          <span className="font-semibold text-gray-800">
                            {formatMoney(wallet.amount, currencyCode)} (
                            {pct.toFixed(1)}%)
                          </span>
                        </div>
                        <div className="h-2.5 rounded-full bg-gray-200">
                          <div
                            className={`h-2.5 rounded-full ${colors[index % colors.length]}`}
                            style={{ width: `${pct}%` }}
                          />
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>
          )}

          {/* Behavioral Highlights & Spending Calendar Heatmap */}
          {analytics && (
            <div className="mt-6 space-y-6 sm:mt-8">
              <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
                <div className="rounded-xl bg-white p-4 shadow-sm sm:p-5">
                  <p className="text-xs font-medium text-gray-500">Peak Spend Day</p>
                  <p className="mt-1.5 text-lg font-bold text-rose-600 sm:text-xl">
                    {analytics.highlights?.peak_day
                      ? formatMoney(analytics.highlights.peak_day.amount, currencyCode)
                      : formatMoney(0, currencyCode)}
                  </p>
                  <p className="mt-1 text-xs text-gray-500">
                    {analytics.highlights?.peak_day
                      ? `${analytics.highlights.peak_day.date} (${analytics.highlights.peak_day.count} txs)`
                      : "No spending days"}
                  </p>
                </div>

                <div className="rounded-xl bg-white p-4 shadow-sm sm:p-5">
                  <p className="text-xs font-medium text-gray-500">
                    No-Spend Streak
                  </p>
                  <p className="mt-1.5 text-lg font-bold text-emerald-600 sm:text-xl">
                    {analytics.highlights?.longest_no_spend_streak || 0} days
                  </p>
                  <p className="mt-1 text-xs text-gray-500">
                    {analytics.highlights?.zero_days || 0} zero-spend days this month
                  </p>
                </div>

                <div className="rounded-xl bg-white p-4 shadow-sm sm:p-5">
                  <p className="text-xs font-medium text-gray-500">
                    Weekend Spend Share
                  </p>
                  <p className="mt-1.5 text-lg font-bold text-indigo-600 sm:text-xl">
                    {analytics.highlights?.weekend_share_pct ?? 0}%
                  </p>
                  <p className="mt-1 text-xs text-gray-500">
                    Top day: {analytics.highlights?.top_weekday || "—"}
                  </p>
                </div>

                <div className="rounded-xl bg-white p-4 shadow-sm sm:p-5">
                  <p className="text-xs font-medium text-gray-500">Top Merchant</p>
                  <p className="mt-1.5 truncate text-lg font-bold text-gray-800 sm:text-xl">
                    {analytics.top_merchants?.[0]?.name || "None"}
                  </p>
                  <p className="mt-1 text-xs text-gray-500">
                    {analytics.top_merchants?.[0]
                      ? `${formatMoney(analytics.top_merchants[0].total_amount, currencyCode)} (${analytics.top_merchants[0].count}x)`
                      : "No transactions"}
                  </p>
                </div>
              </div>

              <SpendingHeatmap
                year={year}
                month={month}
                dailyHeatmap={analytics.daily_heatmap || []}
                currencyCode={currencyCode}
              />

              {/* Day-of-Week Pattern Chart */}
              <div className="rounded-xl bg-white p-4 shadow-sm sm:p-6">
                <div className="mb-4 flex flex-wrap items-center justify-between gap-2 sm:mb-6">
                  <div>
                    <h2 className="text-lg font-bold text-gray-800 sm:text-xl">
                      Day-of-Week Spending Pattern
                    </h2>
                    <p className="text-xs text-gray-500">
                      Compare weekday vs. weekend spending habits
                    </p>
                  </div>
                  <span className="rounded-full bg-indigo-50 px-3 py-1 text-xs font-medium text-indigo-700">
                    Weekend: {analytics.highlights?.weekend_share_pct ?? 0}%
                  </span>
                </div>

                <div className="h-64 sm:h-72">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart
                      data={analytics.weekday_breakdown || []}
                      margin={{ top: 10, right: 12, left: -10, bottom: 10 }}
                    >
                      <CartesianGrid strokeDasharray="3 3" />
                      <XAxis dataKey="day" />
                      <YAxis />
                      <Tooltip
                        formatter={(value, _name, item) => [
                          `${formatMoney(value, currencyCode)} (${item?.payload?.count || 0} txs)`,
                          "Spending",
                        ]}
                      />
                      <Bar dataKey="amount" radius={[6, 6, 0, 0]}>
                        {(analytics.weekday_breakdown || []).map((entry) => (
                          <Cell
                            key={entry.day}
                            fill={entry.is_weekend ? "#8B5CF6" : "#3B82F6"}
                          />
                        ))}
                      </Bar>
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              </div>

              {/* Top Merchants Leaderboard */}
              <DataTable
                title="Top Merchants & Frequent Expenses"
                data={analytics.top_merchants || []}
                columns={merchantColumns}
                searchPlaceholder="Search merchant, category, or wallet..."
                searchFields={["name", "top_category", "top_wallet"]}
                defaultSort={{ key: "total_amount", direction: "desc" }}
                initialPageSize={5}
                emptyMessage="No recurring merchants found for this period."
                rowKey={(item) => item.name}
              />
            </div>
          )}

          {/* Category Report */}
          <div className="mt-6 rounded-xl bg-white p-4 shadow-sm sm:mt-8 sm:p-6">
            <h2 className="mb-4 text-lg font-bold text-gray-800 sm:mb-6 sm:text-xl">
              Category-wise Spending
            </h2>

            {categories.length === 0 ? (
              <p className="text-gray-500">
                No expenses found for this month.
              </p>
            ) : (
              <div className="space-y-6">
                {categories.map((category, index) => {
                  const percentage =
                    total > 0
                      ? (category.amount / total) * 100
                      : 0;

                  return (
                    <div key={category.name}>
                      <div className="mb-2 flex justify-between gap-3">
                        <span className="font-medium text-gray-700">
                          {category.name}
                        </span>

                        <span className="text-right text-gray-600">
                          {formatMoney(category.amount, currencyCode)} (
                          {percentage.toFixed(1)}%)
                        </span>
                      </div>

                      <div className="h-3 rounded-full bg-gray-200">
                        <div
                          className={`h-3 rounded-full ${colors[index % colors.length]}`}
                          style={{ width: `${percentage}%` }}
                        />
                      </div>

                      <p className="mt-1 text-xs text-gray-400">
                        {category.count} expenses
                      </p>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Category Breakdown Data Table */}
          <div className="mt-8">
            <DataTable
              title="Category Breakdown Table"
              data={categories}
              columns={categoryTableColumns}
              searchPlaceholder="Search categories..."
              searchFields={["name"]}
              defaultSort={{ key: "amount", direction: "desc" }}
              initialPageSize={10}
              emptyMessage="No category spending found for this month."
              rowKey={(item) => item.name}
            />
          </div>

          {/* Monthly Transactions Data Table */}
          <div className="mt-8">
            <DataTable
              title="Monthly Transactions"
              data={monthlyExpenses}
              columns={reportTransactionColumns}
              searchPlaceholder="Search transactions by title, category, wallet, or date..."
              searchFields={["title", "category", "payment_method", "date"]}
              filters={[
                {
                  type: "select",
                  key: "category",
                  label: "Category",
                  options: reportCategoryOptions,
                },
                {
                  type: "select",
                  key: "payment_method",
                  label: "Wallet",
                  options: reportWalletOptions,
                  filterFn: (row, value) => (row.payment_method || "Cash") === value,
                },
                { type: "dateRange", key: "date", dateKey: "date" },
              ]}
              defaultSort={{ key: "date", direction: "desc" }}
              initialPageSize={10}
              emptyMessage="No transactions found for this month."
            />
          </div>
        </>
      )}
    </div>
  );
}

