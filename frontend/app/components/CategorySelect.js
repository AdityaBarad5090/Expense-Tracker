"use client";

import { useMemo, useState } from "react";
import { getUserStorageKey } from "../lib/auth";

const STORAGE_KEY = "expenseai_custom_categories";

export const DEFAULT_CATEGORIES = [
  "Food",
  "Travel",
  "Shopping",
  "Entertainment",
  "Health",
  "Other",
];

function loadStoredCategories() {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(getUserStorageKey(STORAGE_KEY));
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed)
      ? parsed.map((c) => String(c).trim()).filter(Boolean)
      : [];
  } catch {
    return [];
  }
}

function saveStoredCategories(categories) {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(
      getUserStorageKey(STORAGE_KEY),
      JSON.stringify(categories)
    );
  } catch {
    // Ignore storage quota errors
  }
}

export default function CategorySelect({
  value,
  onChange,
  existingCategories = [],
  className = "w-full rounded-lg border border-gray-300 p-3",
}) {
  const [customCategories, setCustomCategories] = useState(() =>
    loadStoredCategories()
  );
  const [isAdding, setIsAdding] = useState(false);
  const [newCategory, setNewCategory] = useState("");
  const [inputError, setInputError] = useState("");

  const options = useMemo(() => {
    const seen = new Set();
    const merged = [];

    for (const item of [
      ...DEFAULT_CATEGORIES,
      ...existingCategories,
      ...customCategories,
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
  }, [existingCategories, customCategories, value]);

  const handleSelectChange = (e) => {
    const selected = e.target.value;
    if (selected === "__add_custom__") {
      setIsAdding(true);
      setNewCategory("");
      setInputError("");
      return;
    }
    onChange(selected);
  };

  const handleAddCustom = () => {
    const trimmed = newCategory.trim();
    if (!trimmed) {
      setInputError("Please enter a category name.");
      return;
    }

    const existingMatch = options.find(
      (opt) => opt.toLowerCase() === trimmed.toLowerCase()
    );

    if (existingMatch) {
      onChange(existingMatch);
      setIsAdding(false);
      setNewCategory("");
      setInputError("");
      return;
    }

    const updatedCustom = [...customCategories, trimmed];
    setCustomCategories(updatedCustom);
    saveStoredCategories(updatedCustom);
    onChange(trimmed);
    setIsAdding(false);
    setNewCategory("");
    setInputError("");
  };

  if (isAdding) {
    return (
      <div className="space-y-2">
        <div className="flex flex-col gap-2 sm:flex-row">
          <input
            type="text"
            value={newCategory}
            onChange={(e) => {
              setNewCategory(e.target.value);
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
            placeholder="Enter custom category (e.g. Rent, Subscriptions)"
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

        {inputError && (
          <p className="text-xs text-red-600">{inputError}</p>
        )}
      </div>
    );
  }

  return (
    <div className="flex gap-2">
      <select
        value={value}
        onChange={handleSelectChange}
        className={`${className} min-w-0 flex-1`}
      >
        {options.map((cat) => (
          <option key={cat} value={cat}>
            {cat}
          </option>
        ))}
        <option value="__add_custom__">+ Add Custom Category...</option>
      </select>

      <button
        type="button"
        onClick={() => {
          setIsAdding(true);
          setNewCategory("");
          setInputError("");
        }}
        className="shrink-0 whitespace-nowrap rounded-lg border border-gray-300 px-3 py-2 text-sm font-medium text-gray-700 hover:bg-gray-100"
      >
        + Custom
      </button>
    </div>
  );
}
