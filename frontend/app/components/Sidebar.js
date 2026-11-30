"use client";

import { useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";

const menuItems = [
  { name: "Dashboard", path: "/", icon: "📊" },
  { name: "Expenses", path: "/expenses", icon: "💰" },
  { name: "Budgets", path: "/budgets", icon: "🎯" },
  { name: "Reports", path: "/reports", icon: "📈" },
  { name: "AI Assistant", path: "/assistant", icon: "🤖" },
];

export default function Sidebar() {
  const [isOpen, setIsOpen] = useState(false);
  const pathname = usePathname();

  const activeItem =
    menuItems.find((item) => item.path === pathname) || menuItems[0];

  return (
    <>
      {/* Mobile Top Navbar */}
      <header className="sticky top-0 z-30 flex items-center justify-between bg-slate-900 px-4 py-3 text-white shadow-md md:hidden">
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

        <span className="rounded-full bg-slate-800 px-3 py-1 text-xs font-medium text-gray-200">
          {activeItem.icon} {activeItem.name}
        </span>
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
        className={`fixed inset-y-0 left-0 z-50 flex w-64 flex-col bg-slate-900 p-6 text-white transition-transform duration-200 ease-in-out md:translate-x-0 ${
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
      </aside>
    </>
  );
}
