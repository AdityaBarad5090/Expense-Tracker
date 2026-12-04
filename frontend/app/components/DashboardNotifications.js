"use client";

import Link from "next/link";

const TYPE_STYLES = {
  danger: {
    container: "border-l-4 border-red-500 bg-red-100 text-red-700",
    badge: "bg-red-600 text-white",
    icon: "🚨",
    link: "text-red-700 hover:underline",
  },
  warning: {
    container: "border-l-4 border-yellow-500 bg-yellow-100 text-yellow-700",
    badge: "bg-yellow-500 text-white",
    icon: "⚠️",
    link: "text-yellow-700 hover:underline",
  },
  info: {
    container: "border-l-4 border-blue-500 bg-blue-50 text-blue-700",
    badge: "bg-blue-600 text-white",
    icon: "💡",
    link: "text-blue-700 hover:underline",
  },
};

export default function DashboardNotifications({
  notifications = [],
  dismissedIds = [],
  onDismiss,
  onClearAll,
  onRestoreAll,
  isOpen,
  onToggleOpen,
}) {
  const visible = notifications.filter((n) => !dismissedIds.includes(n.id));
  const hasDismissed = dismissedIds.length > 0 && notifications.length > 0;

  return (
    <section className="mb-6 rounded-xl bg-white p-4 shadow-sm sm:mb-8 sm:p-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <button
          type="button"
          onClick={onToggleOpen}
          className="flex items-center gap-2.5 text-left"
        >
          <span className="text-lg">🔔</span>
          <h3 className="text-base font-bold text-gray-800 sm:text-lg">
            Notifications
          </h3>
          {visible.length > 0 ? (
            <span
              className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${
                visible.some((n) => n.type === "danger")
                  ? "bg-red-600 text-white"
                  : visible.some((n) => n.type === "warning")
                  ? "bg-yellow-500 text-white"
                  : "bg-blue-600 text-white"
              }`}
            >
              {visible.length}
            </span>
          ) : (
            <span className="rounded-full bg-green-100 px-2.5 py-0.5 text-xs font-medium text-green-700">
              All clear
            </span>
          )}
        </button>

        <div className="flex items-center gap-2">
          {visible.length > 0 && (
            <button
              type="button"
              onClick={onClearAll}
              className="rounded-lg border border-gray-300 px-3 py-1.5 text-xs font-medium text-gray-600 hover:bg-gray-100"
            >
              Dismiss All
            </button>
          )}

          {hasDismissed && visible.length < notifications.length && (
            <button
              type="button"
              onClick={onRestoreAll}
              className="rounded-lg bg-blue-50 px-3 py-1.5 text-xs font-medium text-blue-700 hover:bg-blue-100"
            >
              Show All ({notifications.length})
            </button>
          )}

          <button
            type="button"
            onClick={onToggleOpen}
            className="rounded-lg border border-gray-300 px-3 py-1.5 text-xs font-medium text-gray-600 hover:bg-gray-100"
          >
            {isOpen ? "Hide" : "View"}
          </button>
        </div>
      </div>

      {isOpen && (
        <div className="mt-4 space-y-3">
          {visible.length === 0 ? (
            <div className="flex items-center gap-2 rounded-lg bg-green-100 p-3 text-sm font-medium text-green-700">
              <span>✅</span>
              <span>
                All caught up! Your budgets and spending look on track for this month.
              </span>
            </div>
          ) : (
            visible.map((item) => {
              const style = TYPE_STYLES[item.type] || TYPE_STYLES.info;
              return (
                <div
                  key={item.id}
                  className={`flex flex-col justify-between gap-3 rounded-lg p-3.5 sm:flex-row sm:items-center ${style.container}`}
                >
                  <div className="flex items-start gap-3">
                    <span className="mt-0.5 text-base">{style.icon}</span>
                    <div>
                      <p className="text-sm font-bold">{item.title}</p>
                      <p className="mt-0.5 text-xs sm:text-sm">{item.message}</p>
                    </div>
                  </div>

                  <div className="flex shrink-0 items-center justify-end gap-3">
                    {item.actionHref && (
                      <Link
                        href={item.actionHref}
                        className={`text-xs font-semibold sm:text-sm ${style.link}`}
                      >
                        {item.actionLabel || "View"} →
                      </Link>
                    )}

                    <button
                      type="button"
                      onClick={() => onDismiss(item.id)}
                      aria-label={`Dismiss ${item.title}`}
                      className="rounded px-1.5 py-0.5 text-xs font-bold opacity-70 hover:opacity-100"
                    >
                      ✕
                    </button>
                  </div>
                </div>
              );
            })
          )}
        </div>
      )}
    </section>
  );
}
