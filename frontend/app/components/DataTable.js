"use client";

import { useMemo, useState } from "react";
import { exportRowsToCsv } from "../lib/csv";

export default function DataTable({
  title,
  headerRight = null,
  exportConfig = null,
  data = [],
  columns = [],
  searchPlaceholder = "Search...",
  searchFields = [],
  filters = [],
  defaultSort = null,
  initialPageSize = 10,
  pageSizeOptions = [5, 10, 25, 50],
  emptyMessage = "No matching records found.",
  rowKey,
}) {
  const [searchQuery, setSearchQuery] = useState("");
  const [filterValues, setFilterValues] = useState({});
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");
  const [sortConfig, setSortConfig] = useState(defaultSort);
  const [pageSize, setPageSize] = useState(initialPageSize);
  const [currentPage, setCurrentPage] = useState(1);

  const dateFilter = filters.find((f) => f.type === "dateRange");
  const selectFilters = filters.filter((f) => f.type === "select");

  const hasActiveFilters =
    searchQuery.trim() !== "" ||
    dateFrom !== "" ||
    dateTo !== "" ||
    Object.values(filterValues).some((v) => v && v !== "all");

  const clearAllFilters = () => {
    setSearchQuery("");
    setFilterValues({});
    setDateFrom("");
    setDateTo("");
    setCurrentPage(1);
  };

  const filteredData = useMemo(() => {
    const query = searchQuery.trim().toLowerCase();

    return data.filter((row) => {
      if (query) {
        const haystacks =
          typeof searchFields === "function"
            ? searchFields(row)
            : searchFields.map((field) =>
                typeof field === "function" ? field(row) : row?.[field]
              );

        const matched = haystacks.some((val) =>
          String(val ?? "")
            .toLowerCase()
            .includes(query)
        );
        if (!matched) return false;
      }

      for (const filter of selectFilters) {
        const selected = filterValues[filter.key] || "all";
        if (selected === "all") continue;

        const customPredicate = filter.predicate || filter.filterFn;
        if (customPredicate) {
          if (!customPredicate(row, selected)) return false;
        } else {
          const cellValue = String(row?.[filter.key] ?? "").toLowerCase();
          if (cellValue !== String(selected).toLowerCase()) return false;
        }
      }

      if (dateFilter) {
        const dateKey = dateFilter.dateKey || dateFilter.key || "date";
        const rowDate = String(row?.[dateKey] ?? "");
        if (dateFrom && (!rowDate || rowDate < dateFrom)) return false;
        if (dateTo && (!rowDate || rowDate > dateTo)) return false;
      }

      return true;
    });
  }, [data, searchQuery, searchFields, selectFilters, filterValues, dateFilter, dateFrom, dateTo]);

  const sortedData = useMemo(() => {
    if (!sortConfig?.key) return filteredData;

    const column = columns.find((col) => col.key === sortConfig.key);
    if (!column) return filteredData;

    const direction = sortConfig.direction === "asc" ? 1 : -1;

    return [...filteredData].sort((a, b) => {
      const valA = column.sortValue ? column.sortValue(a) : a?.[column.key];
      const valB = column.sortValue ? column.sortValue(b) : b?.[column.key];

      if (valA == null && valB == null) return 0;
      if (valA == null) return 1;
      if (valB == null) return -1;

      if (typeof valA === "number" && typeof valB === "number") {
        return (valA - valB) * direction;
      }

      return String(valA).localeCompare(String(valB), undefined, {
        numeric: true,
        sensitivity: "base",
      }) * direction;
    });
  }, [filteredData, sortConfig, columns]);

  const totalItems = sortedData.length;
  const totalPages = Math.max(1, Math.ceil(totalItems / pageSize));
  const safePage = Math.min(currentPage, totalPages);
  const startIndex = (safePage - 1) * pageSize;
  const paginatedData = sortedData.slice(startIndex, startIndex + pageSize);

  const handleSort = (column) => {
    if (column.sortable === false) return;

    setSortConfig((prev) => {
      if (prev?.key === column.key) {
        return {
          key: column.key,
          direction: prev.direction === "asc" ? "desc" : "asc",
        };
      }
      return { key: column.key, direction: "asc" };
    });
    setCurrentPage(1);
  };

  const renderSortIcon = (column) => {
    if (column.sortable === false) return null;
    if (sortConfig?.key !== column.key) {
      return <span className="ml-1 text-gray-300">↕</span>;
    }
    return (
      <span className="ml-1 text-blue-600">
        {sortConfig.direction === "asc" ? "↑" : "↓"}
      </span>
    );
  };

  return (
    <div className="rounded-xl bg-white p-4 shadow-sm sm:p-6">
      {(title || headerRight || exportConfig) && (
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3 sm:mb-5">
          {title && (
            <h2 className="text-lg font-bold text-gray-800 sm:text-xl">{title}</h2>
          )}
          <div className="flex flex-wrap items-center gap-2">
            {exportConfig && (
              <button
                type="button"
                disabled={sortedData.length === 0}
                onClick={() => {
                  exportRowsToCsv(
                    exportConfig.filename || "export.csv",
                    exportConfig.columns || [],
                    sortedData
                  );
                  if (typeof exportConfig.onExport === "function") {
                    exportConfig.onExport(sortedData.length);
                  }
                }}
                className="rounded-lg border border-gray-300 bg-white px-3 py-1.5 text-xs font-medium text-gray-700 shadow-sm transition hover:bg-gray-50 disabled:cursor-not-allowed disabled:opacity-50"
              >
                ⬇ Export CSV ({sortedData.length})
              </button>
            )}
            {headerRight}
          </div>
        </div>
      )}

      {/* Search & Filters Toolbar */}
      <div className="mb-5 grid grid-cols-1 gap-3 sm:flex sm:flex-wrap sm:items-end">
        <div className="w-full sm:min-w-[220px] sm:flex-1">
          <label className="mb-1 block text-xs font-medium text-gray-500">
            Search
          </label>
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => {
              setSearchQuery(e.target.value);
              setCurrentPage(1);
            }}
            placeholder={searchPlaceholder}
            className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm text-gray-700 outline-none focus:border-blue-500"
          />
        </div>

        {selectFilters.map((filter) => (
          <div key={filter.key} className="w-full sm:w-auto sm:min-w-[150px]">
            <label className="mb-1 block text-xs font-medium text-gray-500">
              {filter.label}
            </label>
            <select
              value={filterValues[filter.key] || "all"}
              onChange={(e) => {
                setFilterValues((prev) => ({
                  ...prev,
                  [filter.key]: e.target.value,
                }));
                setCurrentPage(1);
              }}
              className="w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm text-gray-700 outline-none focus:border-blue-500"
            >
              <option value="all">All</option>
              {filter.options.map((opt) => {
                const value = typeof opt === "string" ? opt : opt.value;
                const label = typeof opt === "string" ? opt : opt.label;
                return (
                  <option key={value} value={value}>
                    {label}
                  </option>
                );
              })}
            </select>
          </div>
        ))}

        {dateFilter && (
          <div className="grid grid-cols-2 gap-2 sm:flex sm:items-end sm:gap-3">
            <div>
              <label className="mb-1 block text-xs font-medium text-gray-500">
                From Date
              </label>
              <input
                type="date"
                value={dateFrom}
                onChange={(e) => {
                  setDateFrom(e.target.value);
                  setCurrentPage(1);
                }}
                className="w-full rounded-lg border border-gray-300 px-2.5 py-2 text-sm text-gray-700 outline-none focus:border-blue-500 sm:px-3"
              />
            </div>

            <div>
              <label className="mb-1 block text-xs font-medium text-gray-500">
                To Date
              </label>
              <input
                type="date"
                value={dateTo}
                onChange={(e) => {
                  setDateTo(e.target.value);
                  setCurrentPage(1);
                }}
                className="w-full rounded-lg border border-gray-300 px-2.5 py-2 text-sm text-gray-700 outline-none focus:border-blue-500 sm:px-3"
              />
            </div>
          </div>
        )}

        {hasActiveFilters && (
          <button
            type="button"
            onClick={clearAllFilters}
            className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm font-medium text-gray-600 hover:bg-gray-100 sm:w-auto"
          >
            Clear Filters
          </button>
        )}
      </div>

      {/* Table */}
      <div className="mobile-scroll-x -mx-4 overflow-x-auto px-4 sm:mx-0 sm:px-0">
        <table className="min-w-full text-left">
          <thead>
            <tr className="border-b bg-gray-50 text-xs uppercase tracking-wider text-gray-500">
              {columns.map((column) => (
                <th
                  key={column.key}
                  onClick={() => handleSort(column)}
                  className={`whitespace-nowrap px-2.5 py-2.5 font-semibold sm:p-3 ${
                    column.align === "right" ? "text-right" : "text-left"
                  } ${
                    column.sortable !== false
                      ? "cursor-pointer select-none hover:text-gray-800"
                      : ""
                  }`}
                >
                  {column.label}
                  {renderSortIcon(column)}
                </th>
              ))}
            </tr>
          </thead>

          <tbody>
            {paginatedData.length === 0 ? (
              <tr>
                <td
                  colSpan={columns.length}
                  className="p-6 text-center text-sm text-gray-500"
                >
                  {emptyMessage}
                </td>
              </tr>
            ) : (
              paginatedData.map((row, index) => {
                const key = rowKey
                  ? rowKey(row, startIndex + index)
                  : row._id ?? row.id ?? startIndex + index;
                return (
                  <tr
                    key={key}
                    className="border-b last:border-0 hover:bg-gray-50"
                  >
                    {columns.map((column) => (
                      <td
                        key={column.key}
                        className={`whitespace-nowrap px-2.5 py-2.5 text-sm text-gray-700 sm:whitespace-normal sm:p-3 ${
                          column.align === "right" ? "text-right" : "text-left"
                        }`}
                      >
                        {column.render
                          ? column.render(row)
                          : row?.[column.key]}
                      </td>
                    ))}
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>

      {/* Pagination & Summary Footer */}
      <div className="mt-4 flex flex-col gap-3 border-t pt-4 text-sm text-gray-500 sm:flex-row sm:items-center sm:justify-between">
        <div>
          Showing{" "}
          <span className="font-medium text-gray-700">
            {totalItems === 0 ? 0 : startIndex + 1}
          </span>
          –
          <span className="font-medium text-gray-700">
            {Math.min(startIndex + pageSize, totalItems)}
          </span>{" "}
          of <span className="font-medium text-gray-700">{totalItems}</span>
          {hasActiveFilters && data.length !== totalItems && (
            <span> (filtered from {data.length})</span>
          )}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 sm:justify-end">
          <div className="flex items-center gap-2">
            <span>Rows:</span>
            <select
              value={pageSize}
              onChange={(e) => {
                setPageSize(Number(e.target.value));
                setCurrentPage(1);
              }}
              className="rounded-md border border-gray-300 bg-white px-2 py-1 text-sm text-gray-700"
            >
              {pageSizeOptions.map((size) => (
                <option key={size} value={size}>
                  {size}
                </option>
              ))}
            </select>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={safePage <= 1}
              onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
              className="rounded-md border border-gray-300 px-3 py-1.5 text-gray-700 hover:bg-gray-100 disabled:cursor-not-allowed disabled:opacity-40"
            >
              Prev
            </button>
            <span className="whitespace-nowrap">
              Page {safePage} of {totalPages}
            </span>
            <button
              type="button"
              disabled={safePage >= totalPages}
              onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
              className="rounded-md border border-gray-300 px-3 py-1.5 text-gray-700 hover:bg-gray-100 disabled:cursor-not-allowed disabled:opacity-40"
            >
              Next
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
