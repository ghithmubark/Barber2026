"use client";

const DEVICE_KEY = "salon_device_id";
const CSRF_KEY = "salon_csrf_token";
const SESSION_KEY = "salon_has_session";
const ACCESS_KEY = "salon_access_token";
const REFRESH_KEY = "salon_refresh_token";
const REFRESHED_KEY = "salon_refreshed_at";

let accessMemory = "";
let refreshMemory = "";

function uuid(): string {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) return crypto.randomUUID();
  return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    return (c === "x" ? r : (r & 0x3) | 0x8).toString(16);
  });
}

export function deviceId(): string {
  if (typeof window === "undefined") return "server-device-0001";
  let value = window.localStorage.getItem(DEVICE_KEY) || "";
  if (!value || !/^[A-Za-z0-9_-]{8,128}$/.test(value)) {
    value = "dev-" + uuid().replace(/-/g, "").slice(0, 24);
    window.localStorage.setItem(DEVICE_KEY, value);
  }
  return value;
}

export function setTokens(access?: string | null, refresh?: string | null): void {
  accessMemory = access || "";
  refreshMemory = refresh || "";
  try {
    if (access) window.sessionStorage.setItem(ACCESS_KEY, access);
    else window.sessionStorage.removeItem(ACCESS_KEY);
    if (refresh) window.localStorage.setItem(REFRESH_KEY, refresh);
    else window.localStorage.removeItem(REFRESH_KEY);
  } catch {}
}

export function getAccessToken(): string {
  if (!accessMemory && typeof window !== "undefined") {
    try { accessMemory = window.sessionStorage.getItem(ACCESS_KEY) || ""; } catch {}
  }
  return accessMemory;
}

export function getRefreshToken(): string {
  if (!refreshMemory && typeof window !== "undefined") {
    try { refreshMemory = window.localStorage.getItem(REFRESH_KEY) || ""; } catch {}
  }
  return refreshMemory;
}

export function clearTokens(): void {
  accessMemory = "";
  refreshMemory = "";
  try {
    window.sessionStorage.removeItem(ACCESS_KEY);
    window.localStorage.removeItem(REFRESH_KEY);
  } catch {}
}

export function setCsrfToken(token?: string | null): void {
  try {
    if (token) window.localStorage.setItem(CSRF_KEY, token);
    else window.localStorage.removeItem(CSRF_KEY);
  } catch {}
}

export function getCsrfToken(): string {
  try { return window.localStorage.getItem(CSRF_KEY) || ""; } catch { return ""; }
}

export function clearCsrfToken(): void { setCsrfToken(null); }

export function markSessionActive(active: boolean): void {
  try {
    if (active) window.localStorage.setItem(SESSION_KEY, "1");
    else window.localStorage.removeItem(SESSION_KEY);
  } catch {}
}

export function hasServerSession(): boolean {
  try { return window.localStorage.getItem(SESSION_KEY) === "1"; } catch { return false; }
}

export function stampRefreshed(): void {
  try { window.sessionStorage.setItem(REFRESHED_KEY, String(Date.now())); } catch {}
}

export function recentlyRefreshed(windowMs = 4000): boolean {
  try {
    const value = Number(window.sessionStorage.getItem(REFRESHED_KEY) || 0);
    return Boolean(value && Date.now() - value < windowMs);
  } catch { return false; }
}

export function authHeaders(extra?: Record<string, string>): Record<string, string> {
  const headers: Record<string, string> = { ...(extra || {}) };
  headers["X-Device-Id"] = deviceId();
  const csrf = getCsrfToken();
  if (csrf) headers["X-CSRF-Token"] = csrf;
  const access = getAccessToken();
  if (access) headers.Authorization = `Bearer ${access}`;
  return headers;
}
