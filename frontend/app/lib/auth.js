export const API_BASE_URL =
  process.env.NEXT_PUBLIC_API_URL || "http://127.0.0.1:8000";

const TOKEN_KEY = "expenseai_token";
const USER_KEY = "expenseai_user";
const AUTH_EVENT = "expenseai-auth-change";

let cachedRawUser = null;
let cachedUser = null;

export function subscribeAuth(callback) {
  if (typeof window === "undefined") return () => {};
  window.addEventListener("storage", callback);
  window.addEventListener(AUTH_EVENT, callback);
  return () => {
    window.removeEventListener("storage", callback);
    window.removeEventListener(AUTH_EVENT, callback);
  };
}

export function getToken() {
  if (typeof window === "undefined") return null;
  try {
    return window.localStorage.getItem(TOKEN_KEY);
  } catch {
    return null;
  }
}

export function getUserSnapshot() {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(USER_KEY);
    if (!raw) {
      cachedRawUser = null;
      cachedUser = null;
      return null;
    }
    if (raw === cachedRawUser) {
      return cachedUser;
    }
    const parsed = JSON.parse(raw);
    if (parsed && parsed.id) {
      cachedRawUser = raw;
      cachedUser = parsed;
      return cachedUser;
    }
  } catch {
    // Ignore invalid JSON
  }
  return null;
}

export function getServerUserSnapshot() {
  return null;
}

export function setAuth(token, user) {
  if (typeof window === "undefined") return;
  try {
    const serialized = JSON.stringify(user);
    cachedRawUser = serialized;
    cachedUser = user;
    window.localStorage.setItem(TOKEN_KEY, token);
    window.localStorage.setItem(USER_KEY, serialized);
    window.dispatchEvent(new Event(AUTH_EVENT));
  } catch {
    // Ignore storage quota errors
  }
}

export function clearAuth() {
  if (typeof window === "undefined") return;
  try {
    cachedRawUser = null;
    cachedUser = null;
    window.localStorage.removeItem(TOKEN_KEY);
    window.localStorage.removeItem(USER_KEY);
    window.dispatchEvent(new Event(AUTH_EVENT));
  } catch {
    // Ignore storage errors
  }
}

export function getUserStorageKey(baseKey) {
  const user = getUserSnapshot();
  return user?.id ? `${baseKey}_${user.id}` : baseKey;
}

export async function authFetch(pathOrUrl, options = {}) {
  const url = pathOrUrl.startsWith("http")
    ? pathOrUrl
    : `${API_BASE_URL}${pathOrUrl}`;

  const token = getToken();
  const headers = {
    ...(options.headers || {}),
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
  };

  const response = await fetch(url, {
    ...options,
    headers,
  });

  if (response.status === 401 && typeof window !== "undefined") {
    clearAuth();
  }

  return response;
}
