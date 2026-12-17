"use client";

import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import DataTable from "../components/DataTable";
import CategorySelect, { DEFAULT_CATEGORIES } from "../components/CategorySelect";
import { authFetch } from "../lib/auth";
import { useToast } from "../components/ToastProvider";
import {
  formatMoney,
  getCurrencyInfo,
  getCurrencySnapshot,
  getServerCurrencySnapshot,
  subscribeCurrency,
} from "../lib/currency";

function parseParticipantNames(input) {
  const seen = new Set();
  const names = [];
  for (const part of String(input || "").split(",")) {
    const clean = part.trim();
    if (!clean) continue;
    const key = clean.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      names.push(clean);
    }
  }
  return names;
}

function getTodayDateString() {
  return new Date().toISOString().slice(0, 10);
}

export default function SplitExpensesPage() {
  const [splits, setSplits] = useState([]);
  const [loadingList, setLoadingList] = useState(true);
  const [isFormOpen, setIsFormOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [busySplitKey, setBusySplitKey] = useState("");

  const [title, setTitle] = useState("");
  const [totalAmount, setTotalAmount] = useState("");
  const [category, setCategory] = useState("Food");
  const [date, setDate] = useState(getTodayDateString);
  const [participantsInput, setParticipantsInput] = useState("");
  const [addToExpenses, setAddToExpenses] = useState(true);

  const toast = useToast();
  const currencyCode = useSyncExternalStore(
    subscribeCurrency,
    getCurrencySnapshot,
    getServerCurrencySnapshot
  );
  const currencySymbol = getCurrencyInfo(currencyCode).symbol;

  useEffect(() => {
    let active = true;

    async function loadSplits() {
      try {
        const res = await authFetch("/splits");
        if (res.status === 401) return;
        const data = await res.json();
        if (!res.ok || !data.success) {
          throw new Error(data.message || "Failed to load split expenses");
        }
        if (active) {
          setSplits(Array.isArray(data.splits) ? data.splits : []);
        }
      } catch (err) {
        if (active) {
          toast.error(err.message || "Failed to load split expenses");
        }
      } finally {
        if (active) {
          setLoadingList(false);
        }
      }
    }

    loadSplits();
    return () => {
      active = false;
    };
  }, [toast]);

  const parsedParticipants = useMemo(
    () => parseParticipantNames(participantsInput),
    [participantsInput]
  );

  const splitPreview = useMemo(() => {
    const amountNum = Number(totalAmount);
    if (!Number.isFinite(amountNum) || amountNum <= 0 || parsedParticipants.length === 0) {
      return null;
    }
    const totalCents = Math.round(amountNum * 100);
    const headcount = parsedParticipants.length + 1;
    const baseCents = Math.floor(totalCents / headcount);
    const remainder = totalCents % headcount;
    const yourShare = (baseCents + (remainder > 0 ? 1 : 0)) / 100;
    const shares = parsedParticipants.map((name, idx) => ({
      name,
      share: (baseCents + (idx + 1 < remainder ? 1 : 0)) / 100,
    }));
    return {
      headcount,
      yourShare,
      shares,
    };
  }, [totalAmount, parsedParticipants]);

  const categoryOptions = useMemo(() => {
    const unique = new Set(DEFAULT_CATEGORIES);
    for (const s of splits) {
      if (s.category) unique.add(s.category);
    }
    return Array.from(unique);
  }, [splits]);

  const summary = useMemo(() => {
    let totalShared = 0;
    let yourTotalShare = 0;
    let pendingOwed = 0;
    let settledBack = 0;
    const friendPendingMap = new Map();

    for (const split of splits) {
      totalShared += Number(split.total_amount || 0);
      yourTotalShare += Number(split.your_share || 0);

      for (const p of split.participants || []) {
        const share = Number(p.share || 0);
        if (p.settled) {
          settledBack += share;
        } else {
          pendingOwed += share;
          const prev = friendPendingMap.get(p.name) || { name: p.name, amount: 0, count: 0 };
          prev.amount += share;
          prev.count += 1;
          friendPendingMap.set(p.name, prev);
        }
      }
    }

    const friendBalances = Array.from(friendPendingMap.values()).sort(
      (a, b) => b.amount - a.amount
    );

    return {
      totalShared,
      yourTotalShare,
      pendingOwed,
      settledBack,
      friendBalances,
    };
  }, [splits]);

  const openModal = () => {
    setTitle("");
    setTotalAmount("");
    setCategory("Food");
    setDate(getTodayDateString());
    setParticipantsInput("");
    setAddToExpenses(true);
    setIsFormOpen(true);
  };

  const handleCreateSplit = async (e) => {
    e.preventDefault();
    if (!title.trim()) {
      toast.error("Please enter an expense title.");
      return;
    }
    const parsedAmount = Number(totalAmount);
    if (!Number.isFinite(parsedAmount) || parsedAmount <= 0) {
      toast.error("Total amount must be greater than 0.");
      return;
    }
    if (parsedParticipants.length === 0) {
      toast.error("Add at least one person to split with.");
      return;
    }

    setSubmitting(true);
    try {
      const res = await authFetch("/splits", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: title.trim(),
          total_amount: parsedAmount,
          category: category || "Other",
          participants: parsedParticipants,
          date: date || getTodayDateString(),
          add_to_expenses: addToExpenses,
        }),
      });
      if (res.status === 401) return;
      const data = await res.json();
      if (!res.ok || !data.success) {
        throw new Error(data.message || "Failed to create split expense");
      }

      setSplits((prev) => [data.split, ...prev]);
      setIsFormOpen(false);
      toast.success(
        addToExpenses
          ? "Split created and your share added to Expenses!"
          : "Split expense created!"
      );
    } catch (err) {
      toast.error(err.message || "Failed to create split expense");
    } finally {
      setSubmitting(false);
    }
  };

  const handleToggleParticipant = async (splitId, participant) => {
    const nextSettled = !participant.settled;
    const key = `${splitId}:${participant.name}`;
    setBusySplitKey(key);
    try {
      const res = await authFetch(`/splits/${splitId}/settle`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          participant_name: participant.name,
          settled: nextSettled,
        }),
      });
      if (res.status === 401) return;
      const data = await res.json();
      if (!res.ok || !data.success) {
        throw new Error(data.message || "Failed to update settlement status");
      }

      setSplits((prev) => prev.map((s) => (s.id === splitId ? data.split : s)));
      toast.success(
        nextSettled
          ? `Marked ${participant.name} as settled.`
          : `Reopened ${participant.name}'s balance.`
      );
    } catch (err) {
      toast.error(err.message || "Could not update settlement");
    } finally {
      setBusySplitKey("");
    }
  };

  const handleSettleAll = async (split) => {
    setBusySplitKey(`${split.id}:all`);
    try {
      const res = await authFetch(`/splits/${split.id}/settle`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          settle_all: true,
          settled: true,
        }),
      });
      if (res.status === 401) return;
      const data = await res.json();
      if (!res.ok || !data.success) {
        throw new Error(data.message || "Failed to settle split");
      }

      setSplits((prev) => prev.map((s) => (s.id === split.id ? data.split : s)));
      toast.success(`"${split.title}" fully settled!`);
    } catch (err) {
      toast.error(err.message || "Could not settle split");
    } finally {
      setBusySplitKey("");
    }
  };

  const handleDeleteSplit = async (split) => {
    setBusySplitKey(`${split.id}:delete`);
    try {
      const res = await authFetch(`/splits/${split.id}`, {
        method: "DELETE",
      });
      if (res.status === 401) return;
      const data = await res.json();
      if (!res.ok || !data.success) {
        throw new Error(data.message || "Failed to delete split");
      }

      setSplits((prev) => prev.filter((s) => s.id !== split.id));
      toast.success("Split expense deleted.");
    } catch (err) {
      toast.error(err.message || "Could not delete split");
    } finally {
      setBusySplitKey("");
    }
  };

  const columns = [
    {
      key: "title",
      label: "Bill",
      render: (row) => (
        <div>
          <p className="font-medium text-gray-800">{row.title}</p>
          {row.added_to_expenses && (
            <span className="mt-0.5 inline-block rounded bg-indigo-50 px-1.5 py-0.5 text-[11px] font-medium text-indigo-700">
              In Expenses
            </span>
          )}
        </div>
      ),
    },
    {
      key: "total_amount",
      label: "Total",
      sortValue: (row) => Number(row.total_amount),
      render: (row) => (
        <span className="font-semibold text-gray-800">
          {formatMoney(row.total_amount, currencyCode)}
        </span>
      ),
    },
    {
      key: "your_share",
      label: "Your Share",
      sortValue: (row) => Number(row.your_share),
      render: (row) => (
        <span className="font-medium text-blue-700">
          {formatMoney(row.your_share, currencyCode)}
        </span>
      ),
    },
    {
      key: "category",
      label: "Category",
      render: (row) => (
        <span className="inline-block rounded-full bg-blue-50 px-2.5 py-1 text-xs font-medium text-blue-700">
          {row.category}
        </span>
      ),
    },
    {
      key: "date",
      label: "Date",
    },
    {
      key: "participants",
      label: "Participants (Click to toggle)",
      sortable: false,
      render: (row) => (
        <div className="flex flex-wrap gap-1.5">
          {(row.participants || []).map((p) => {
            const isBusy = busySplitKey === `${row.id}:${p.name}`;
            return (
              <button
                key={p.name}
                type="button"
                disabled={isBusy}
                onClick={() => handleToggleParticipant(row.id, p)}
                title={p.settled ? "Click to mark pending" : "Click to mark settled"}
                className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-xs font-medium transition ${
                  p.settled
                    ? "border-emerald-200 bg-emerald-50 text-emerald-700 hover:bg-emerald-100"
                    : "border-amber-200 bg-amber-50 text-amber-800 hover:bg-amber-100"
                } disabled:opacity-50`}
              >
                <span>{p.settled ? "✓" : "○"}</span>
                <span>{p.name}</span>
                <span className="opacity-75">
                  ({formatMoney(p.share, currencyCode)})
                </span>
              </button>
            );
          })}
        </div>
      ),
    },
    {
      key: "status",
      label: "Status",
      sortValue: (row) => (row.settled ? 1 : 0),
      render: (row) => {
        const pendingAmount = (row.participants || [])
          .filter((p) => !p.settled)
          .reduce((sum, p) => sum + Number(p.share || 0), 0);

        return row.settled ? (
          <span className="inline-block rounded-full bg-emerald-100 px-2.5 py-1 text-xs font-semibold text-emerald-800">
            Settled
          </span>
        ) : (
          <span className="inline-block rounded-full bg-amber-100 px-2.5 py-1 text-xs font-semibold text-amber-800">
            Owed {formatMoney(pendingAmount, currencyCode)}
          </span>
        );
      },
    },
    {
      key: "actions",
      label: "Actions",
      sortable: false,
      render: (row) => (
        <div className="flex flex-wrap gap-2">
          {!row.settled && (
            <button
              type="button"
              disabled={busySplitKey === `${row.id}:all`}
              onClick={() => handleSettleAll(row)}
              className="rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-emerald-700 disabled:opacity-50"
            >
              Settle All
            </button>
          )}
          <button
            type="button"
            disabled={busySplitKey === `${row.id}:delete`}
            onClick={() => handleDeleteSplit(row)}
            className="rounded-lg bg-red-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-red-700 disabled:opacity-50"
          >
            Delete
          </button>
        </div>
      ),
    },
  ];

  const filters = [
    {
      key: "status",
      label: "Status",
      type: "select",
      options: ["Pending", "Settled"],
      filterFn: (row, value) => (row.settled ? "Settled" : "Pending") === value,
    },
    {
      key: "category",
      label: "Category",
      type: "select",
      options: categoryOptions,
    },
    {
      key: "date",
      label: "Date Range",
      type: "dateRange",
    },
  ];

  return (
    <div className="min-h-screen bg-gray-100 p-4 sm:p-6">
      <div className="mx-auto max-w-6xl space-y-6">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h1 className="text-2xl font-bold text-gray-800 sm:text-3xl">
              Split Expenses
            </h1>
            <p className="text-sm text-gray-500">
              Divide shared bills with friends and track pending settlements
            </p>
          </div>

          <button
            type="button"
            onClick={openModal}
            className="w-full rounded-lg bg-blue-600 px-5 py-2.5 text-sm font-medium text-white shadow-sm transition hover:bg-blue-700 sm:w-auto"
          >
            + Split Expense
          </button>
        </div>

        {/* Summary Cards */}
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <div className="rounded-xl bg-white p-5 shadow">
            <p className="text-sm font-medium text-gray-500">Total Shared Bills</p>
            <p className="mt-2 text-2xl font-bold text-gray-800">
              {formatMoney(summary.totalShared, currencyCode)}
            </p>
            <p className="mt-1 text-xs text-gray-500">
              Across {splits.length} split {splits.length === 1 ? "bill" : "bills"}
            </p>
          </div>

          <div className="rounded-xl bg-white p-5 shadow">
            <p className="text-sm font-medium text-gray-500">Your Total Share</p>
            <p className="mt-2 text-2xl font-bold text-blue-600">
              {formatMoney(summary.yourTotalShare, currencyCode)}
            </p>
            <p className="mt-1 text-xs text-gray-500">Your portion of shared costs</p>
          </div>

          <div className="rounded-xl bg-white p-5 shadow">
            <p className="text-sm font-medium text-gray-500">Owed to You</p>
            <p className="mt-2 text-2xl font-bold text-amber-600">
              {formatMoney(summary.pendingOwed, currencyCode)}
            </p>
            <p className="mt-1 text-xs text-gray-500">
              {summary.friendBalances.length}{" "}
              {summary.friendBalances.length === 1 ? "person" : "people"} with open balances
            </p>
          </div>

          <div className="rounded-xl bg-white p-5 shadow">
            <p className="text-sm font-medium text-gray-500">Settled Back</p>
            <p className="mt-2 text-2xl font-bold text-emerald-600">
              {formatMoney(summary.settledBack, currencyCode)}
            </p>
            <p className="mt-1 text-xs text-gray-500">Collected from participants</p>
          </div>
        </div>

        {/* Friend Balances Overview */}
        {summary.friendBalances.length > 0 && (
          <div className="rounded-xl bg-white p-5 shadow">
            <div className="mb-3 flex items-center justify-between">
              <h2 className="text-base font-semibold text-gray-800">
                Pending Balances by Friend
              </h2>
              <span className="text-xs text-gray-500">
                Click participant pills below to mark settled
              </span>
            </div>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4">
              {summary.friendBalances.map((friend) => (
                <div
                  key={friend.name}
                  className="flex items-center justify-between rounded-lg border border-amber-200 bg-amber-50/70 px-4 py-3"
                >
                  <div>
                    <p className="font-semibold text-gray-800">{friend.name}</p>
                    <p className="text-xs text-gray-500">
                      {friend.count} pending {friend.count === 1 ? "bill" : "bills"}
                    </p>
                  </div>
                  <p className="text-sm font-bold text-amber-700">
                    {formatMoney(friend.amount, currencyCode)}
                  </p>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Data Table */}
        <DataTable
          title={loadingList ? "Loading Split Expenses..." : "Shared Bills History"}
          data={splits}
          columns={columns}
          searchPlaceholder="Search bills, categories, or friend names..."
          searchFields={[
            "title",
            "category",
            "date",
            (row) => (row.participants || []).map((p) => p.name).join(" "),
          ]}
          filters={filters}
          exportConfig={{
            filename: `split-expenses-${new Date().toISOString().slice(0, 10)}.csv`,
            columns: [
              { key: "title", label: "Bill" },
              {
                key: "total_amount",
                label: "Total Amount",
                numeric: true,
                value: (row) => Number(row.total_amount || 0).toFixed(2),
              },
              {
                key: "your_share",
                label: "Your Share",
                numeric: true,
                value: (row) => Number(row.your_share || 0).toFixed(2),
              },
              { key: "category", label: "Category" },
              { key: "date", label: "Date" },
              {
                key: "status",
                label: "Status",
                value: (row) => (row.settled ? "Settled" : "Pending"),
              },
              {
                key: "participants",
                label: "Participants",
                value: (row) =>
                  (row.participants || [])
                    .map(
                      (p) =>
                        `${p.name}: ${Number(p.share || 0).toFixed(2)} (${
                          p.settled ? "Settled" : "Pending"
                        })`
                    )
                    .join("; "),
              },
            ],
            onExport: (count) => toast.success(`Exported ${count} split bills to CSV!`),
          }}
          defaultSort={{ key: "date", direction: "desc" }}
          emptyMessage="No split expenses yet. Click '+ Split Expense' to divide your first bill!"
        />
      </div>

      {/* Add Split Expense Modal */}
      {isFormOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-2xl bg-white p-6 shadow-xl">
            <div className="mb-4 flex items-center justify-between">
              <h2 className="text-xl font-bold text-gray-800">Split New Expense</h2>
              <button
                type="button"
                onClick={() => setIsFormOpen(false)}
                className="rounded-lg px-2 py-1 text-sm text-gray-500 hover:bg-gray-100"
              >
                ✕
              </button>
            </div>

            <form onSubmit={handleCreateSplit} className="space-y-4">
              <div>
                <label className="mb-1 block text-sm font-medium text-gray-700">
                  Expense Title
                </label>
                <input
                  type="text"
                  required
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder="e.g. Friday Dinner, Goa Hotel, Uber Airport"
                  className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-blue-500 focus:outline-none"
                />
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-sm font-medium text-gray-700">
                    Total Bill ({currencySymbol})
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    min="0.01"
                    required
                    value={totalAmount}
                    onChange={(e) => setTotalAmount(e.target.value)}
                    placeholder="0.00"
                    className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-blue-500 focus:outline-none"
                  />
                </div>

                <div>
                  <label className="mb-1 block text-sm font-medium text-gray-700">
                    Date
                  </label>
                  <input
                    type="date"
                    value={date}
                    onChange={(e) => setDate(e.target.value)}
                    className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-blue-500 focus:outline-none"
                  />
                </div>
              </div>

              <div>
                <label className="mb-1 block text-sm font-medium text-gray-700">
                  Category
                </label>
                <CategorySelect
                  value={category}
                  onChange={setCategory}
                  existingCategories={categoryOptions}
                />
              </div>

              <div>
                <label className="mb-1 block text-sm font-medium text-gray-700">
                  Split With (comma-separated friend names)
                </label>
                <input
                  type="text"
                  required
                  value={participantsInput}
                  onChange={(e) => setParticipantsInput(e.target.value)}
                  placeholder="e.g. Rahul, Priya, Aman"
                  className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-blue-500 focus:outline-none"
                />
              </div>

              {/* Equal Split Live Preview */}
              {splitPreview && (
                <div className="rounded-xl border border-blue-200 bg-blue-50 p-3.5 text-sm">
                  <p className="font-semibold text-blue-900">
                    Equal Split Preview ({splitPreview.headcount} people)
                  </p>
                  <div className="mt-2 space-y-1 text-xs text-blue-800">
                    <div className="flex justify-between font-semibold">
                      <span>You</span>
                      <span>{formatMoney(splitPreview.yourShare, currencyCode)}</span>
                    </div>
                    {splitPreview.shares.map((item) => (
                      <div key={item.name} className="flex justify-between">
                        <span>{item.name} owes you</span>
                        <span>{formatMoney(item.share, currencyCode)}</span>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              <label className="flex cursor-pointer items-center gap-2.5 text-sm text-gray-700">
                <input
                  type="checkbox"
                  checked={addToExpenses}
                  onChange={(e) => setAddToExpenses(e.target.checked)}
                  className="h-4 w-4 rounded border-gray-300 text-blue-600"
                />
                <span>Also add my share to personal Expenses</span>
              </label>

              <div className="flex justify-end gap-3 pt-2">
                <button
                  type="button"
                  onClick={() => setIsFormOpen(false)}
                  className="rounded-lg border border-gray-300 px-4 py-2 text-sm font-medium text-gray-700 hover:bg-gray-50"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="rounded-lg bg-blue-600 px-5 py-2 text-sm font-medium text-white hover:bg-blue-700 disabled:opacity-50"
                >
                  {submitting ? "Saving..." : "Create Split"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
