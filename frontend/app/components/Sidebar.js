"use client";

import { useState, useSyncExternalStore } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useToast } from "./ToastProvider";
import {
  authFetch,
  clearAuth,
  getServerUserSnapshot,
  getToken,
  getUserSnapshot,
  setAuth,
  subscribeAuth,
} from "../lib/auth";
import {
  CURRENCIES,
  getCurrencySnapshot,
  getServerCurrencySnapshot,
  setCurrencyCode,
  subscribeCurrency,
} from "../lib/currency";

const THEME_STORAGE_KEY = "expenseai_theme";
const THEME_EVENT = "expenseai-theme-change";

const menuItems = [
  { name: "Dashboard", path: "/", icon: "📊" },
  { name: "Expenses", path: "/expenses", icon: "💰" },
  { name: "Split Expenses", path: "/splits", icon: "🤝" },
  { name: "Budgets", path: "/budgets", icon: "🎯" },
  { name: "Reports", path: "/reports", icon: "📈" },
  { name: "AI Assistant", path: "/assistant", icon: "🤖" },
  { name: "Profile", path: "/profile", icon: "👤" },
];

function subscribeTheme(callback) {
  if (typeof window === "undefined") return () => {};
  window.addEventListener("storage", callback);
  window.addEventListener(THEME_EVENT, callback);
  return () => {
    window.removeEventListener("storage", callback);
    window.removeEventListener(THEME_EVENT, callback);
  };
}

function getThemeSnapshot() {
  if (typeof document === "undefined") return "light";
  return document.documentElement.classList.contains("dark") ? "dark" : "light";
}

function getServerThemeSnapshot() {
  return "light";
}

export default function Sidebar() {
  const [isOpen, setIsOpen] = useState(false);
  const pathname = usePathname();
  const router = useRouter();
  const toast = useToast();
  const theme = useSyncExternalStore(
    subscribeTheme,
    getThemeSnapshot,
    getServerThemeSnapshot
  );
  const user = useSyncExternalStore(
    subscribeAuth,
    getUserSnapshot,
    getServerUserSnapshot
  );
  const currencyCode = useSyncExternalStore(
    subscribeCurrency,
    getCurrencySnapshot,
    getServerCurrencySnapshot
  );
  const isDark = theme === "dark";

  const handleCurrencyChange = async (nextCode) => {
    setCurrencyCode(nextCode);
    toast.success(`Currency switched to ${nextCode}`);
    if (!user || !getToken()) return;
    try {
      const response = await authFetch("/auth/profile", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: user.name, currency: nextCode }),
      });
      if (response.ok) {
        const data = await response.json();
        if (data.success && data.token && data.user) {
          setAuth(data.token, data.user);
        }
      }
    } catch {
      // Local currency preference already saved
    }
  };

  const toggleTheme = () => {
    const nextTheme = isDark ? "light" : "dark";
    document.documentElement.classList.toggle("dark", nextTheme === "dark");
    try {
      window.localStorage.setItem(THEME_STORAGE_KEY, nextTheme);
    } catch {
      // Ignore storage errors
    }
    window.dispatchEvent(new Event(THEME_EVENT));
  };

  const handleLogout = () => {
    setIsOpen(false);
    clearAuth();
    toast.info("Signed out successfully.");
    router.replace("/login");
  };

  const activeItem =
    menuItems.find((item) => item.path === pathname) || menuItems[0];

  return (
    <>
      {/* Mobile Top Navbar */}
      <header className="sticky top-0 z-30 flex items-center justify-between bg-slate-900 px-4 py-3 text-white shadow-md dark:border-b dark:border-slate-800 dark:bg-slate-950 md:hidden">
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={() => setIsOpen(true)}
            aria-label="Open navigation menu"
            className="rounded-lg p-2 text-gray-200 hover:bg-slate-800 hover:text-white"
          >
            <svg
              className="h-6 w-6"
              fill="none"
              stroke="currentColor"
              viewBox="0 0 24 24"
            >
              <path
                strokeLinecap="round"
                strokeLinejoin="round"
                strokeWidth={2}
                d="M4 6h16M4 12h16M4 18h16"
              />
            </svg>
          </button>

          <span className="text-lg font-bold tracking-tight">ExpenseAI</span>
        </div>

        <div className="flex items-center gap-2">
          <span className="rounded-full bg-slate-800 px-3 py-1 text-xs font-medium text-gray-200">
            {activeItem.icon} {activeItem.name}
          </span>

          <div className="flex items-center justify-between gap-2 rounded-lg bg-slate-800/80 px-3 py-2">
            <span className="text-xs font-medium text-gray-300">Currency</span>
            <select
              aria-label="Select Currency"
              value={currencyCode}
              onChange={(e) => handleCurrencyChange(e.target.value)}
              className="sidebar-select rounded border px-2 py-1 text-xs font-medium outline-none"
            >
              {CURRENCIES.map((c) => (
                <option key={c.code} value={c.code}>
                  {c.symbol} {c.code}
                </option>
              ))}
            </select>
          </div>

          <button
            type="button"
            onClick={toggleTheme}
            aria-label={isDark ? "Switch to light mode" : "Switch to dark mode"}
            title={isDark ? "Light Mode" : "Dark Mode"}
            className="rounded-lg bg-slate-800 p-2 text-sm text-gray-200 hover:bg-slate-700"
          >
            {isDark ? "☀️" : "🌙"}
          </button>
        </div>
      </header>

      {/* Mobile Backdrop */}
      {isOpen && (
        <div
          onClick={() => setIsOpen(false)}
          className="fixed inset-0 z-40 bg-black/50 backdrop-blur-[1px] md:hidden"
        />
      )}

      {/* Responsive Sidebar (Drawer on mobile, Fixed on md+) */}
      <aside
        className={`fixed inset-y-0 left-0 z-50 flex w-64 flex-col bg-slate-900 p-6 text-white transition-transform duration-200 ease-in-out dark:border-r dark:border-slate-800 dark:bg-slate-950 md:translate-x-0 ${
          isOpen ? "translate-x-0" : "-translate-x-full"
        }`}
      >
        <div className="mb-8 flex items-center justify-between">
          <h1 className="text-2xl font-bold">ExpenseAI</h1>

          <button
            type="button"
            onClick={() => setIsOpen(false)}
            aria-label="Close navigation menu"
            className="rounded-lg p-1.5 text-gray-400 hover:bg-slate-800 hover:text-white md:hidden"
          >
            ✕
          </button>
        </div>

        <nav className="space-y-2">
          {menuItems.map((item) => {
            const isActive = pathname === item.path;
            return (
              <Link
                key={item.path}
                href={item.path}
                onClick={() => setIsOpen(false)}
                className={`flex items-center rounded-lg px-3 py-3 text-sm font-medium transition ${
                  isActive
                    ? "bg-blue-600 text-white shadow-sm"
                    : "text-gray-300 hover:bg-slate-800 hover:text-white"
                }`}
              >
                <span className="mr-3 text-base">{item.icon}</span>
                {item.name}
              </Link>
            );
          })}
        </nav>

        {/* User Profile, Logout & Dark Mode Toggle */}
        <div className="mt-auto space-y-3 border-t border-slate-800 pt-4">
          {user && (
            <div className="rounded-lg bg-slate-800/60 px-3 py-2.5">
              <Link
                href="/profile"
                onClick={() => setIsOpen(false)}
                className="block rounded transition hover:opacity-80"
              >
                <p className="truncate text-sm font-semibold text-white">
                  {user.name}
                </p>
                <p className="truncate text-xs text-gray-400">{user.email}</p>
              </Link>

              <button
                type="button"
                onClick={handleLogout}
                className="mt-2.5 w-full rounded-md bg-red-600/90 px-3 py-1.5 text-xs font-medium text-white transition hover:bg-red-600"
              >
                Logout
              </button>
            </div>
          )}

          <div className="flex items-center justify-between gap-2 rounded-lg bg-slate-800/80 px-3 py-2">
            <span className="text-xs font-medium text-gray-300">Currency</span>
            <select
              aria-label="Select Currency"
              value={currencyCode}
              onChange={(e) => handleCurrencyChange(e.target.value)}
              className="sidebar-select rounded border px-2 py-1 text-xs font-medium outline-none"
            >
              {CURRENCIES.map((c) => (
                <option key={c.code} value={c.code}>
                  {c.symbol} {c.code}
                </option>
              ))}
            </select>
          </div>

          <button
            type="button"
            onClick={toggleTheme}
            aria-label={isDark ? "Switch to light mode" : "Switch to dark mode"}
            className="flex w-full items-center justify-between rounded-lg bg-slate-800/80 px-3 py-2.5 text-sm font-medium text-gray-200 transition hover:bg-slate-800"
          >
            <span className="flex items-center gap-2.5">
              <span>{isDark ? "☀️" : "🌙"}</span>
              <span>{isDark ? "Light Mode" : "Dark Mode"}</span>
            </span>

            <span
              className={`relative inline-flex h-5 w-9 items-center rounded-full transition-colors ${
                isDark ? "bg-blue-600" : "bg-slate-600"
              }`}
            >
              <span
                className={`inline-block h-3.5 w-3.5 transform rounded-full bg-slate-50 transition-transform ${
                  isDark ? "translate-x-4.5" : "translate-x-1"
                }`}
              />
            </span>
          </button>
        </div>
      </aside>
    </>
  );
}
