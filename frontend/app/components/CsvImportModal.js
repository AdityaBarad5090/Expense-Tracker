"use client";

import { useState } from "react";
import { authFetch } from "../lib/auth";
import { downloadCsvFile } from "../lib/csv";
import { formatMoney } from "../lib/currency";
import { DEFAULT_PAYMENT_METHODS } from "./PaymentMethodSelect";
import { useToast } from "./ToastProvider";

const SAMPLE_CSV = [
  "title,amount,category,payment_method,date",
  "Morning Coffee,5.50,Food,UPI,2026-04-10",
  "Metro Pass,32.00,,Debit Card,2026-04-11",
  "Electricity Bill,84.25,Bills,Credit Card,2026-04-12",
].join("\r\n");

export default function CsvImportModal({
  isOpen,
  onClose,
  onImported,
  categoryOptions = [],
  currencyCode = "USD",
}) {
  const [csvContent, setCsvContent] = useState("");
  const [fileName, setFileName] = useState("");
  const [autoCategorize, setAutoCategorize] = useState(true);
  const [previewRows, setPreviewRows] = useState([]);
  const [skippedRows, setSkippedRows] = useState([]);
  const [hasPreviewed, setHasPreviewed] = useState(false);
  const [loadingPreview, setLoadingPreview] = useState(false);
  const [importing, setImporting] = useState(false);
  const toast = useToast();

  if (!isOpen) return null;

  const resetModalState = () => {
    setCsvContent("");
    setFileName("");
    setAutoCategorize(true);
    setPreviewRows([]);
    setSkippedRows([]);
    setHasPreviewed(false);
    setLoadingPreview(false);
    setImporting(false);
  };

  const handleClose = () => {
    resetModalState();
    onClose();
  };

  const handleFileChange = (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setFileName(file.name);
    setHasPreviewed(false);
    setPreviewRows([]);
    setSkippedRows([]);

    const reader = new FileReader();
    reader.onload = () => {
      setCsvContent(typeof reader.result === "string" ? reader.result : "");
    };
    reader.onerror = () => {
      toast.error("Failed to read CSV file.");
    };
    reader.readAsText(file);
  };

  const handlePreview = async () => {
    if (!csvContent.trim()) {
      toast.error("Please upload or paste CSV data first.");
      return;
    }

    setLoadingPreview(true);
    try {
      const res = await authFetch("/expenses/import-csv", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          csv_content: csvContent,
          auto_categorize: autoCategorize,
          categories: categoryOptions,
          dry_run: true,
        }),
      });
      if (res.status === 401) return;
      const data = await res.json();
      if (!res.ok || !data.success) {
        throw new Error(data.message || "Failed to parse CSV");
      }

      setPreviewRows(Array.isArray(data.rows) ? data.rows : []);
      setSkippedRows(Array.isArray(data.skipped) ? data.skipped : []);
      setHasPreviewed(true);
      toast.info(`Parsed ${data.valid_count || 0} valid expense rows.`);
    } catch (err) {
      toast.error(err.message || "Could not parse CSV");
    } finally {
      setLoadingPreview(false);
    }
  };

  const handleCategoryChange = (index, nextCategory) => {
    setPreviewRows((prev) =>
      prev.map((row, i) =>
        i === index ? { ...row, category: nextCategory, ai_categorized: false } : row
      )
    );
  };

  const handlePaymentMethodChange = (index, nextMethod) => {
    setPreviewRows((prev) =>
      prev.map((row, i) =>
        i === index ? { ...row, payment_method: nextMethod } : row
      )
    );
  };

  const handleRemovePreviewRow = (index) => {
    setPreviewRows((prev) => prev.filter((_, i) => i !== index));
  };

  const handleConfirmImport = async () => {
    if (previewRows.length === 0) {
      toast.error("No valid rows selected to import.");
      return;
    }

    setImporting(true);
    try {
      const res = await authFetch("/expenses/import-csv", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          rows: previewRows,
          dry_run: false,
        }),
      });
      if (res.status === 401) return;
      const data = await res.json();
      if (!res.ok || !data.success) {
        throw new Error(data.message || "Failed to import expenses");
      }

      toast.success(`Imported ${data.imported_count} expenses!`);
      resetModalState();
      onImported();
      onClose();
    } catch (err) {
      toast.error(err.message || "Failed to import expenses");
    } finally {
      setImporting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-3 sm:p-4">
      <div className="max-h-[90vh] w-full max-w-3xl overflow-y-auto rounded-2xl bg-white p-5 shadow-xl sm:p-6">
        <div className="mb-4 flex items-center justify-between">
          <div>
            <h2 className="text-xl font-bold text-gray-800">Import Expenses from CSV</h2>
            <p className="text-xs text-gray-500">
              Supports Title/Description, Amount, optional Category, and Date columns
            </p>
          </div>
          <button
            type="button"
            onClick={handleClose}
            className="rounded-lg px-2 py-1 text-gray-400 hover:bg-gray-100 hover:text-gray-600"
            aria-label="Close CSV import modal"
          >
            ✕
          </button>
        </div>

        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-dashed border-gray-300 bg-gray-50 p-4">
            <div className="space-y-1">
              <label className="block text-sm font-medium text-gray-700">
                Choose CSV File
              </label>
              <input
                type="file"
                accept=".csv,text/csv"
                onChange={handleFileChange}
                className="block text-xs text-gray-600 file:mr-3 file:rounded-lg file:border-0 file:bg-blue-600 file:px-3 file:py-1.5 file:text-xs file:font-medium file:text-white hover:file:bg-blue-700"
              />
              {fileName && (
                <p className="text-xs text-emerald-700">Loaded: {fileName}</p>
              )}
            </div>

            <button
              type="button"
              onClick={() => downloadCsvFile("sample-expenses.csv", SAMPLE_CSV)}
              className="rounded-lg border border-gray-300 bg-white px-3 py-1.5 text-xs font-medium text-gray-700 hover:bg-gray-100"
            >
              ⬇ Download Sample CSV
            </button>
          </div>

          <div>
            <label className="mb-1 block text-xs font-medium text-gray-500">
              Or paste CSV text directly
            </label>
            <textarea
              rows={4}
              value={csvContent}
              onChange={(e) => {
                setCsvContent(e.target.value);
                setHasPreviewed(false);
              }}
              placeholder={"title,amount,category,date\nCoffee,5.50,Food,2026-04-10"}
              className="w-full rounded-lg border border-gray-300 p-2.5 font-mono text-xs focus:border-blue-500 focus:outline-none"
            />
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3">
            <label className="flex cursor-pointer items-center gap-2 text-sm text-gray-700">
              <input
                type="checkbox"
                checked={autoCategorize}
                onChange={(e) => setAutoCategorize(e.target.checked)}
                className="h-4 w-4 rounded border-gray-300 text-blue-600"
              />
              <span>✨ AI Auto-Categorize blank categories</span>
            </label>

            <button
              type="button"
              disabled={loadingPreview || !csvContent.trim()}
              onClick={handlePreview}
              className="rounded-lg bg-indigo-600 px-4 py-2 text-sm font-medium text-white hover:bg-indigo-700 disabled:opacity-50"
            >
              {loadingPreview ? "Parsing CSV..." : "Preview Import"}
            </button>
          </div>

          {hasPreviewed && (
            <div className="space-y-3 border-t border-gray-200 pt-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-sm font-semibold text-gray-800">
                  Preview ({previewRows.length} ready to import)
                </p>
                {skippedRows.length > 0 && (
                  <span className="rounded-full bg-amber-100 px-2.5 py-0.5 text-xs font-medium text-amber-800">
                    {skippedRows.length} skipped
                  </span>
                )}
              </div>

              {skippedRows.length > 0 && (
                <div className="max-h-24 overflow-y-auto rounded-lg border border-amber-200 bg-amber-50 p-2.5 text-xs text-amber-800">
                  {skippedRows.map((err, idx) => (
                    <p key={idx}>
                      Row {err.row}: {err.reason}
                    </p>
                  ))}
                </div>
              )}

              {previewRows.length > 0 ? (
                <div className="max-h-64 overflow-auto rounded-lg border border-gray-200">
                  <table className="w-full border-collapse text-left text-xs">
                    <thead className="sticky top-0 bg-gray-50 text-gray-600">
                      <tr>
                        <th className="px-3 py-2">Date</th>
                        <th className="px-3 py-2">Title</th>
                        <th className="px-3 py-2">Amount</th>
                        <th className="px-3 py-2">Category</th>
                        <th className="px-3 py-2">Wallet</th>
                        <th className="px-2 py-2"></th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-gray-100">
                      {previewRows.map((row, idx) => (
                        <tr key={`${row.row}-${idx}`}>
                          <td className="whitespace-nowrap px-3 py-2 text-gray-600">
                            {row.date}
                          </td>
                          <td className="px-3 py-2 font-medium text-gray-800">
                            {row.title}
                          </td>
                          <td className="whitespace-nowrap px-3 py-2 font-semibold text-gray-800">
                            {formatMoney(row.amount, currencyCode)}
                          </td>
                          <td className="px-3 py-2">
                            <div className="flex items-center gap-1.5">
                              <select
                                value={row.category}
                                onChange={(e) => handleCategoryChange(idx, e.target.value)}
                                className="rounded border border-gray-300 px-2 py-1 text-xs"
                              >
                                {Array.from(
                                  new Set([...categoryOptions, row.category].filter(Boolean))
                                ).map((cat) => (
                                  <option key={cat} value={cat}>
                                    {cat}
                                  </option>
                                ))}
                              </select>
                              {row.ai_categorized && (
                                <span
                                  title="AI suggested category"
                                  className="rounded bg-blue-50 px-1.5 py-0.5 text-[10px] font-medium text-blue-700"
                                >
                                  ✨ AI
                                </span>
                              )}
                            </div>
                          </td>
                          <td className="px-3 py-2">
                            <select
                              value={row.payment_method || "Cash"}
                              onChange={(e) => handlePaymentMethodChange(idx, e.target.value)}
                              className="rounded border border-gray-300 px-2 py-1 text-xs"
                            >
                              {Array.from(
                                new Set([
                                  ...DEFAULT_PAYMENT_METHODS,
                                  row.payment_method || "Cash",
                                ])
                              ).map((method) => (
                                <option key={method} value={method}>
                                  {method}
                                </option>
                              ))}
                            </select>
                          </td>
                          <td className="px-2 py-2 text-right">
                            <button
                              type="button"
                              onClick={() => handleRemovePreviewRow(idx)}
                              className="rounded px-1.5 py-0.5 text-gray-400 hover:bg-red-50 hover:text-red-600"
                              title="Remove row"
                            >
                              ✕
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <p className="text-sm text-gray-500">No valid rows to import.</p>
              )}
            </div>
          )}

          <div className="flex justify-end gap-3 border-t border-gray-200 pt-3">
            <button
              type="button"
              onClick={handleClose}
              className="rounded-lg border border-gray-300 px-4 py-2 text-sm font-medium text-gray-700 hover:bg-gray-50"
            >
              Cancel
            </button>
            {hasPreviewed && previewRows.length > 0 && (
              <button
                type="button"
                disabled={importing}
                onClick={handleConfirmImport}
                className="rounded-lg bg-blue-600 px-5 py-2 text-sm font-medium text-white hover:bg-blue-700 disabled:opacity-50"
              >
                {importing
                  ? "Importing..."
                  : `Import ${previewRows.length} Expense${previewRows.length === 1 ? "" : "s"}`}
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
