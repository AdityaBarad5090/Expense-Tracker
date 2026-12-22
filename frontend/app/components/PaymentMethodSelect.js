"use client";

import { useMemo, useState } from "react";
import { getUserStorageKey } from "../lib/auth";

const STORAGE_KEY = "expenseai_custom_payment_methods";

export const DEFAULT_PAYMENT_METHODS = [
  "UPI",
  "Credit Card",
  "Debit Card",
  "Cash",
  "Bank Transfer",
  "Wallet",
];

function loadStoredMethods() {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(getUserStorageKey(STORAGE_KEY));
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed)
      ? parsed.map((m) => String(m).trim()).filter(Boolean)
      : [];
  } catch {
    return [];
  }
}

function saveStoredMethods(methods) {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(
      getUserStorageKey(STORAGE_KEY),
      JSON.stringify(methods)
    );
  } catch {
    // Ignore storage quota errors
  }
}

export default function PaymentMethodSelect({
  value,
  onChange,
  existingMethods = [],
  className = "w-full rounded-lg border border-gray-300 p-3",
}) {
  const [customMethods, setCustomMethods] = useState(() => loadStoredMethods());
  const [isAdding, setIsAdding] = useState(false);
  const [newMethod, setNewMethod] = useState("");
  const [inputError, setInputError] = useState("");

  const options = useMemo(() => {
    const seen = new Set();
    const merged = [];

    for (const item of [
      ...DEFAULT_PAYMENT_METHODS,
      ...existingMethods,
      ...customMethods,
      value,
    ]) {
      const trimmed = String(item || "").trim();
      if (!trimmed) continue;
      const lower = trimmed.toLowerCase();
      if (!seen.has(lower)) {
        seen.add(lower);
        merged.push(trimmed);
      }
    }

    return merged;
  }, [existingMethods, customMethods, value]);

  const handleSelectChange = (e) => {
    const selected = e.target.value;
    if (selected === "__add_custom__") {
      setIsAdding(true);
      setNewMethod("");
      setInputError("");
      return;
    }
    onChange(selected);
  };

  const handleAddCustom = () => {
    const trimmed = newMethod.trim();
    if (!trimmed) {
      setInputError("Please enter a payment method or wallet name.");
      return;
    }

    const existingMatch = options.find(
      (opt) => opt.toLowerCase() === trimmed.toLowerCase()
    );

    if (existingMatch) {
      onChange(existingMatch);
      setIsAdding(false);
      setNewMethod("");
      setInputError("");
      return;
    }

    const updatedCustom = [...customMethods, trimmed];
    setCustomMethods(updatedCustom);
    saveStoredMethods(updatedCustom);
    onChange(trimmed);
    setIsAdding(false);
    setNewMethod("");
    setInputError("");
  };

  if (isAdding) {
    return (
      <div className="space-y-2">
        <div className="flex flex-col gap-2 sm:flex-row">
          <input
            type="text"
            value={newMethod}
            onChange={(e) => {
              setNewMethod(e.target.value);
              if (inputError) setInputError("");
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                handleAddCustom();
              } else if (e.key === "Escape") {
                e.preventDefault();
                setIsAdding(false);
                setInputError("");
              }
            }}
            placeholder="e.g. HDFC Credit Card, Paytm Wallet"
            autoFocus
            className="min-w-0 flex-1 rounded-lg border border-gray-300 p-3 text-sm outline-none focus:border-blue-500"
          />

          <div className="flex gap-2">
            <button
              type="button"
              onClick={handleAddCustom}
              className="flex-1 rounded-lg bg-blue-600 px-4 py-2.5 text-sm font-medium text-white hover:bg-blue-700 sm:flex-initial"
            >
              Add
            </button>

            <button
              type="button"
              onClick={() => {
                setIsAdding(false);
                setInputError("");
              }}
              className="flex-1 rounded-lg bg-gray-200 px-3 py-2.5 text-sm font-medium text-gray-700 hover:bg-gray-300 sm:flex-initial"
            >
              Cancel
            </button>
          </div>
        </div>

        {inputError && <p className="text-xs text-red-600">{inputError}</p>}
      </div>
    );
  }

  return (
    <select value={value} onChange={handleSelectChange} className={className}>
      {options.map((method) => (
        <option key={method} value={method}>
          {method}
        </option>
      ))}
      <option value="__add_custom__">+ Add Custom Wallet / Method...</option>
    </select>
  );
}
