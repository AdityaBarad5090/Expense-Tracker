import { getUserSnapshot, getUserStorageKey } from "./auth";

export const CURRENCIES = [
  { code: "INR", symbol: "₹", pdfPrefix: "Rs.", locale: "en-IN", label: "INR (₹) - Indian Rupee" },
  { code: "USD", symbol: "$", pdfPrefix: "USD", locale: "en-US", label: "USD ($) - US Dollar" },
  { code: "EUR", symbol: "€", pdfPrefix: "EUR", locale: "de-DE", label: "EUR (€) - Euro" },
  { code: "GBP", symbol: "£", pdfPrefix: "GBP", locale: "en-GB", label: "GBP (£) - British Pound" },
];

export const DEFAULT_CURRENCY_CODE = "INR";
const CURRENCY_STORAGE_KEY = "expenseai_currency";
const CURRENCY_EVENT = "expenseai-currency-change";

export function getCurrencyInfo(code) {
  const upper = String(code || DEFAULT_CURRENCY_CODE).toUpperCase();
  return CURRENCIES.find((c) => c.code === upper) || CURRENCIES[0];
}

export function subscribeCurrency(callback) {
  if (typeof window === "undefined") return () => {};
  window.addEventListener("storage", callback);
  window.addEventListener(CURRENCY_EVENT, callback);
  window.addEventListener("expenseai-auth-change", callback);
  return () => {
    window.removeEventListener("storage", callback);
    window.removeEventListener(CURRENCY_EVENT, callback);
    window.removeEventListener("expenseai-auth-change", callback);
  };
}

export function getCurrencySnapshot() {
  if (typeof window === "undefined") return DEFAULT_CURRENCY_CODE;
  try {
    const stored = window.localStorage.getItem(
      getUserStorageKey(CURRENCY_STORAGE_KEY)
    );
    if (stored && CURRENCIES.some((c) => c.code === stored)) {
      return stored;
    }
    const user = getUserSnapshot();
    if (user?.currency && CURRENCIES.some((c) => c.code === user.currency)) {
      return user.currency;
    }
  } catch {
    // Ignore storage errors
  }
  return DEFAULT_CURRENCY_CODE;
}

export function getServerCurrencySnapshot() {
  return DEFAULT_CURRENCY_CODE;
}

export function setCurrencyCode(code) {
  if (typeof window === "undefined") return;
  const info = getCurrencyInfo(code);
  try {
    window.localStorage.setItem(
      getUserStorageKey(CURRENCY_STORAGE_KEY),
      info.code
    );
    window.dispatchEvent(new Event(CURRENCY_EVENT));
  } catch {
    // Ignore storage errors
  }
}

export function formatMoney(amount, currencyCode, options = {}) {
  const info = getCurrencyInfo(currencyCode);
  const num = Number(amount || 0);
  const { minimumFractionDigits = 2, maximumFractionDigits = 2 } = options;
  return `${info.symbol}${num.toLocaleString(info.locale, {
    minimumFractionDigits,
    maximumFractionDigits,
  })}`;
}

export function formatMoneyPdf(amount, currencyCode) {
  const info = getCurrencyInfo(currencyCode);
  const num = Number(amount || 0);
  return `${info.pdfPrefix} ${num.toLocaleString(info.locale, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}
