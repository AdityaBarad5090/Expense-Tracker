"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";

const ToastContext = createContext(null);

const TOAST_STYLES = {
  success: {
    wrapper:
      "border-l-4 border-green-500 bg-white text-gray-800 dark:bg-slate-800 dark:text-slate-100",
    icon: "✅",
  },
  error: {
    wrapper:
      "border-l-4 border-red-500 bg-white text-gray-800 dark:bg-slate-800 dark:text-slate-100",
    icon: "❌",
  },
  warning: {
    wrapper:
      "border-l-4 border-yellow-500 bg-white text-gray-800 dark:bg-slate-800 dark:text-slate-100",
    icon: "⚠️",
  },
  info: {
    wrapper:
      "border-l-4 border-blue-500 bg-white text-gray-800 dark:bg-slate-800 dark:text-slate-100",
    icon: "ℹ️",
  },
};

export function ToastProvider({ children }) {
  const [toasts, setToasts] = useState([]);
  const timersRef = useRef(new Map());

  const dismiss = useCallback((id) => {
    const timer = timersRef.current.get(id);
    if (timer) {
      clearTimeout(timer);
      timersRef.current.delete(id);
    }
    setToasts((prev) => prev.filter((item) => item.id !== id));
  }, []);

  const push = useCallback(
    (type, message, duration = 3500) => {
      if (!message) return;
      const id = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

      setToasts((prev) => [...prev.slice(-4), { id, type, message }]);

      if (duration > 0) {
        const timer = setTimeout(() => {
          timersRef.current.delete(id);
          setToasts((prev) => prev.filter((item) => item.id !== id));
        }, duration);
        timersRef.current.set(id, timer);
      }
    },
    []
  );

  useEffect(() => {
    const activeTimers = timersRef.current;
    return () => {
      activeTimers.forEach((timer) => clearTimeout(timer));
      activeTimers.clear();
    };
  }, []);

  const toast = useMemo(
    () => ({
      success: (msg, duration) => push("success", msg, duration),
      error: (msg, duration) => push("error", msg, duration),
      warning: (msg, duration) => push("warning", msg, duration),
      info: (msg, duration) => push("info", msg, duration),
      dismiss,
    }),
    [push, dismiss]
  );

  return (
    <ToastContext.Provider value={toast}>
      {children}

      {toasts.length > 0 && (
        <div
          aria-live="polite"
          className="pointer-events-none fixed top-4 right-4 z-[100] flex w-[calc(100vw-2rem)] max-w-sm flex-col gap-2.5 sm:top-5 sm:right-5"
        >
          {toasts.map((item) => {
            const style = TOAST_STYLES[item.type] || TOAST_STYLES.info;
            return (
              <div
                key={item.id}
                role="status"
                className={`pointer-events-auto flex items-start justify-between gap-3 rounded-xl border border-gray-200 p-3.5 shadow-lg transition-all dark:border-slate-700 ${style.wrapper}`}
              >
                <div className="flex items-start gap-2.5">
                  <span className="text-base leading-5">{style.icon}</span>
                  <p className="text-sm font-medium leading-5">{item.message}</p>
                </div>

                <button
                  type="button"
                  onClick={() => dismiss(item.id)}
                  aria-label="Dismiss notification"
                  className="rounded px-1 text-xs font-bold text-gray-400 hover:text-gray-700 dark:hover:text-gray-200"
                >
                  ✕
                </button>
              </div>
            );
          })}
        </div>
      )}
    </ToastContext.Provider>
  );
}

export function useToast() {
  const ctx = useContext(ToastContext);
  if (!ctx) {
    return {
      success: () => {},
      error: () => {},
      warning: () => {},
      info: () => {},
      dismiss: () => {},
    };
  }
  return ctx;
}
