"use client";

import { useMemo, useState } from "react";
import { formatMoney } from "../lib/currency";

const LEVEL_CLASSES = {
  0: "bg-gray-100 text-gray-500 border-gray-200 dark:bg-slate-800 dark:text-slate-400 dark:border-slate-700",
  1: "bg-emerald-100 text-emerald-900 border-emerald-200 dark:bg-emerald-950/60 dark:text-emerald-200 dark:border-emerald-800",
  2: "bg-emerald-300 text-emerald-950 border-emerald-400 dark:bg-emerald-800/70 dark:text-emerald-100 dark:border-emerald-600",
  3: "bg-amber-300 text-amber-950 border-amber-400 dark:bg-amber-700/80 dark:text-amber-50 dark:border-amber-500",
  4: "bg-rose-500 text-white border-rose-600 dark:bg-rose-600 dark:text-white dark:border-rose-400",
};

const SHORT_MONTHS = [
  "Jan", "Feb", "Mar", "Apr", "May", "Jun",
  "Jul", "Aug", "Sep", "Oct", "Nov", "Dec",
];

const WEEKDAYS_SUN = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

export default function SpendingHeatmap({
  year,
  month,
  dailyHeatmap = [],
  currencyCode = "INR",
}) {
  const [viewMode, setViewMode] = useState("month");
  const [selectedDay, setSelectedDay] = useState(null);

  const dayLookup = useMemo(() => {
    const map = new Map();
    for (const item of dailyHeatmap) {
      map.set(item.date, item);
    }
    return map;
  }, [dailyHeatmap]);

  const monthCells = useMemo(() => {
    const y = Number(year);
    const m = Number(month);
    if (!y || !m) return [];

    const firstWeekday = new Date(y, m - 1, 1).getDay();
    const totalDays = new Date(y, m, 0).getDate();
    const cells = [];

    for (let i = 0; i < firstWeekday; i += 1) {
      cells.push({ empty: true, key: `pad-${i}` });
    }

    for (let day = 1; day <= totalDays; day += 1) {
      const dateStr = `${y}-${String(m).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
      const info = dayLookup.get(dateStr) || {
        date: dateStr,
        amount: 0,
        count: 0,
        level: 0,
      };
      cells.push({
        empty: false,
        day,
        ...info,
      });
    }

    return cells;
  }, [year, month, dayLookup]);

  const yearWeeks = useMemo(() => {
    const y = Number(year);
    if (!y) return [];

    const start = new Date(Date.UTC(y, 0, 1));
    const end = new Date(Date.UTC(y, 11, 31));
    const padStart = start.getUTCDay();

    const weeks = [];
    let currentWeek = [];

    for (let i = 0; i < padStart; i += 1) {
      currentWeek.push(null);
    }

    const cursor = new Date(start);
    while (cursor <= end) {
      const dateStr = cursor.toISOString().slice(0, 10);
      const info = dayLookup.get(dateStr) || {
        date: dateStr,
        amount: 0,
        count: 0,
        level: 0,
      };
      currentWeek.push({
        ...info,
        monthIndex: cursor.getUTCMonth(),
        dayNum: cursor.getUTCDate(),
      });

      if (currentWeek.length === 7) {
        weeks.push(currentWeek);
        currentWeek = [];
      }

      cursor.setUTCDate(cursor.getUTCDate() + 1);
    }

    if (currentWeek.length > 0) {
      while (currentWeek.length < 7) {
        currentWeek.push(null);
      }
      weeks.push(currentWeek);
    }

    return weeks;
  }, [year, dayLookup]);

  return (
    <div className="rounded-xl bg-white p-4 shadow-sm sm:p-6">
      <div className="mb-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 className="text-lg font-bold text-gray-800 sm:text-xl">
            Spending Calendar Heatmap
          </h2>
          <p className="text-xs text-gray-500">
            Click or hover any day to inspect daily spend intensity
          </p>
        </div>

        <div className="flex items-center gap-2">
          <div className="inline-flex rounded-lg border border-gray-200 bg-gray-100 p-1">
            <button
              type="button"
              onClick={() => setViewMode("month")}
              className={`rounded-md px-3 py-1.5 text-xs font-medium transition ${
                viewMode === "month"
                  ? "bg-white text-blue-600 shadow-sm"
                  : "text-gray-600 hover:text-gray-800"
              }`}
            >
              {SHORT_MONTHS[Number(month) - 1] || "Month"} View
            </button>
            <button
              type="button"
              onClick={() => setViewMode("year")}
              className={`rounded-md px-3 py-1.5 text-xs font-medium transition ${
                viewMode === "year"
                  ? "bg-white text-blue-600 shadow-sm"
                  : "text-gray-600 hover:text-gray-800"
              }`}
            >
              {year} Year Grid
            </button>
          </div>
        </div>
      </div>

      {/* Selected / Hovered Day Inspector */}
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-gray-200 bg-gray-50 px-3 py-2 text-xs">
        {selectedDay ? (
          <div className="flex flex-wrap items-center gap-2 text-gray-700">
            <span className="font-semibold">{selectedDay.date}</span>
            <span>·</span>
            <span className="font-bold text-blue-600">
              {formatMoney(selectedDay.amount, currencyCode)}
            </span>
            <span>·</span>
            <span>
              {selectedDay.count} {selectedDay.count === 1 ? "expense" : "expenses"}
            </span>
          </div>
        ) : (
          <span className="text-gray-500">
            Hover or tap a day cell to inspect its spending details
          </span>
        )}

        <div className="flex items-center gap-1.5 text-[11px] text-gray-500">
          <span>No spend</span>
          {[0, 1, 2, 3, 4].map((lvl) => (
            <span
              key={lvl}
              className={`inline-block h-3.5 w-3.5 rounded-sm border ${LEVEL_CLASSES[lvl]}`}
            />
          ))}
          <span>Peak</span>
        </div>
      </div>

      {viewMode === "month" ? (
        <div>
          <div className="mb-1.5 grid grid-cols-7 gap-1.5 text-center text-xs font-semibold text-gray-500">
            {WEEKDAYS_SUN.map((d) => (
              <div key={d} className="py-1">
                {d}
              </div>
            ))}
          </div>

          <div className="grid grid-cols-7 gap-1.5 sm:gap-2">
            {monthCells.map((cell) => {
              if (cell.empty) {
                return <div key={cell.key} className="h-14 rounded-lg sm:h-16" />;
              }

              const isSelected = selectedDay?.date === cell.date;
              return (
                <button
                  key={cell.date}
                  type="button"
                  onMouseEnter={() => setSelectedDay(cell)}
                  onClick={() => setSelectedDay(cell)}
                  className={`flex h-14 flex-col justify-between rounded-lg border p-1.5 text-left transition sm:h-16 sm:p-2 ${
                    LEVEL_CLASSES[cell.level]
                  } ${isSelected ? "ring-2 ring-blue-500 ring-offset-1" : ""}`}
                >
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-bold">{cell.day}</span>
                    {cell.count > 0 && (
                      <span className="hidden text-[10px] opacity-80 sm:inline">
                        {cell.count}tx
                      </span>
                    )}
                  </div>
                  <p className="truncate text-[10px] font-semibold sm:text-xs">
                    {cell.amount > 0 ? formatMoney(cell.amount, currencyCode) : "—"}
                  </p>
                </button>
              );
            })}
          </div>
        </div>
      ) : (
        <div className="overflow-x-auto pb-2">
          <div className="inline-flex min-w-max gap-1">
            <div className="mr-1.5 flex flex-col justify-between py-5 text-[10px] text-gray-400">
              <span>Sun</span>
              <span>Tue</span>
              <span>Thu</span>
              <span>Sat</span>
            </div>

            {yearWeeks.map((week, weekIdx) => {
              const firstRealDay = week.find((d) => d !== null);
              const showMonthLabel =
                firstRealDay && firstRealDay.dayNum <= 7;

              return (
                <div key={weekIdx} className="flex flex-col gap-1">
                  <div className="h-4 text-[10px] font-medium text-gray-500">
                    {showMonthLabel ? SHORT_MONTHS[firstRealDay.monthIndex] : ""}
                  </div>
                  {week.map((dayCell, dayIdx) => {
                    if (!dayCell) {
                      return <div key={`empty-${weekIdx}-${dayIdx}`} className="h-3.5 w-3.5" />;
                    }
                    const isSelected = selectedDay?.date === dayCell.date;
                    return (
                      <button
                        key={dayCell.date}
                        type="button"
                        onMouseEnter={() => setSelectedDay(dayCell)}
                        onClick={() => setSelectedDay(dayCell)}
                        title={`${dayCell.date}: ${formatMoney(dayCell.amount, currencyCode)} (${dayCell.count} txs)`}
                        className={`h-3.5 w-3.5 rounded-sm border transition ${
                          LEVEL_CLASSES[dayCell.level]
                        } ${isSelected ? "ring-2 ring-blue-500" : ""}`}
                      />
                    );
                  })}
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
