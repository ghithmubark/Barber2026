"use client";

import { Capacitor } from "@capacitor/core";
import { markReachable } from "@/lib/connectivity";
import { isCurrentPath, routePath } from "@/lib/nav";
import { canDo, type UserLike } from "@/lib/permissions";
import {
  authHeaders,
  clearCsrfToken,
  clearTokens,
  deviceId,
  getAccessToken,
  getCsrfToken,
  getRefreshToken,
  hasServerSession,
  markSessionActive,
  recentlyRefreshed,
  setCsrfToken,
  setTokens,
  stampRefreshed,
} from "@/lib/session";

export type User = UserLike;

export interface Employee {
  id: number;
  employee_code: string;
  name: string;
  job_title?: string | null;
  department_name?: string | null;
  company_name?: string | null;
  phone?: string | null;
  gender?: string | null;
  is_active?: boolean;
}

export interface ServiceItem {
  id: number;
  service_number: string;
  barber_id: string;
  barber_code_snapshot: string;
  barber_name_snapshot: string;
  employee_id?: number | null;
  employee_code: string;
  employee_name_snapshot?: string | null;
  department_snapshot?: string | null;
  company_snapshot?: string | null;
  service_type: string;
  amount: number;
  note?: string | null;
  status: "pending" | "approved" | "rejected";
  needs_review?: boolean;
  submitted_at: string;
  decided_at?: string | null;
  decided_note?: string | null;
}

export interface ReportItem {
  id: number;
  service_number: string;
  barber_code: string;
  barber_name: string;
  employee_code: string;
  employee_name: string | null;
  department: string | null;
  company: string | null;
  service_type: string;
  amount: number;
  status: string;
  needs_review: boolean;
  note: string | null;
  decided_note: string | null;
  submitted_at: string | null;
  decided_at: string | null;
  raw: ServiceItem;
}

export interface ReportSummary {
  total_count: number;
  approved_count: number;
  pending_count: number;
  rejected_count: number;
  total_amount: number;
  approved_amount: number;
  pending_amount: number;
  unique_employees: number;
  by_status: Array<{ status: string; count: number; amount: number }>;
  by_barber: Array<{ barber_code: string; barber_name: string; count: number; amount: number; approved: number }>;
  by_type: Array<{ service_type: string; count: number; amount: number }>;
  by_day: Array<{ day: string; count: number; amount: number }>;
}

export interface Notice {
  id: number;
  title: string;
  body: string;
  link?: string | null;
  read_at?: string | null;
  created_at: string;
}

export interface LoginResponse {
  access_token?: string | null;
  refresh_token?: string | null;
  token_type?: string;
  user?: User;
  csrf_token?: string | null;
  totp_required?: boolean;
  totp_setup_required?: boolean;
  totp_secret?: string | null;
  totp_uri?: string | null;
  totp_recovery_codes?: string[] | null;
}

export interface Options {
  service_types: string[];
  departments: string[];
  companies: string[];
  job_titles: string[];
}

const FALLBACK_API = "http://localhost:8011";

function normalizeBase(value: string): string {
  return (value || "").trim().replace(/\/+$/, "");
}

export function apiBase(): string {
  const env = normalizeBase(process.env.NEXT_PUBLIC_API_URL || "");
  if (typeof window === "undefined") return env || FALLBACK_API;
  let override = "";
  try {
    const cfg = JSON.parse(window.localStorage.getItem("salon_config") || "{}");
    override = normalizeBase(cfg.server_url || "");
  } catch {}
  // على الجهاز الحقيقي لا يعني localhost جهاز الخادم — استخدم رابط الإنتاج أو config.
  if (Capacitor.isNativePlatform()) {
    return override || env || "https://barber2026.onrender.com";
  }
  if (override) return override;
  if (window.location.protocol === "https:" && window.location.hostname !== "localhost") {
    return ""; // نفس الأصل على الاستضافة
  }
  if (["localhost", "127.0.0.1"].includes(window.location.hostname)) {
    return `http://${window.location.hostname}:8011`;
  }
  return env || window.location.origin;
}

function bases(): string[] {
  const list = [apiBase()];
  if (typeof window !== "undefined") {
    const origin = window.location.origin;
    if (!list.includes(origin)) list.push(origin);
  }
  const fallback = normalizeBase(process.env.NEXT_PUBLIC_API_URL || FALLBACK_API);
  if (fallback && !list.includes(fallback)) list.push(fallback);
  return Array.from(new Set(list.filter(Boolean)));
}

function sleep(ms: number) { return new Promise((r) => setTimeout(r, ms)); }

async function fetchWithTimeout(url: string, options: RequestInit, timeoutMs = 90000): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

async function refreshSession(base: string): Promise<boolean> {
  if (recentlyRefreshed()) return Boolean(getAccessToken());
  // على الويب تُحفظ رموز الجلسة في كوكيز HttpOnly ولا تظهر للـ JavaScript،
  // لذلك نطلب التجديد دائماً ونعتمد على الكوكي المرسل تلقائياً (credentials: include).
  const token = getRefreshToken();
  try {
    const headers = authHeaders({ "Content-Type": "application/json" });
    const res = await fetchWithTimeout(`${base}/api/auth/refresh`, {
      method: "POST",
      headers,
      body: JSON.stringify({ refresh_token: token }),
      credentials: "include",
      cache: "no-store",
    });
    if (!res.ok) return false;
    const data = (await res.json()) as LoginResponse;
    if (data.csrf_token) setCsrfToken(data.csrf_token);
    setTokens(data.access_token, data.refresh_token || token);
    if (data.user) saveSession(data);
    stampRefreshed();
    return Boolean(getAccessToken());
  } catch {
    return false;
  }
}

function detailMessage(detail: unknown): string {
  if (typeof detail === "string") return detail;
  if (Array.isArray(detail)) {
    return detail.map((item) => (item && typeof item === "object" ? String((item as { msg?: unknown }).msg || "") : String(item))).filter(Boolean).join("، ");
  }
  if (detail && typeof detail === "object") return String((detail as { msg?: unknown }).msg || "");
  return "";
}

export function logout(): void {
  const base = apiBase();
  if (base) {
    void fetch(`${base}/api/auth/logout`, {
      method: "POST",
      credentials: "include",
      headers: authHeaders({ "Content-Type": "application/json" }),
      cache: "no-store",
    }).catch(() => {});
  }
  clearTokens();
  clearCsrfToken();
  markSessionActive(false);
  try {
    window.localStorage.removeItem("user");
    window.sessionStorage.removeItem("salon_user");
  } catch {}
}

export function getStoredUser(): User | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem("user") || window.sessionStorage.getItem("salon_user") || "";
    return raw ? (JSON.parse(raw) as User) : null;
  } catch { return null; }
}

export function saveSession(data: LoginResponse): void {
  if (data.access_token || data.refresh_token) {
    setTokens(data.access_token, data.refresh_token);
  }
  if (data.csrf_token) setCsrfToken(data.csrf_token);
  if (data.user) {
    try {
      window.localStorage.setItem("user", JSON.stringify(data.user));
      window.sessionStorage.setItem("salon_user", JSON.stringify(data.user));
    } catch {}
    markSessionActive(true);
  }
}

async function request<T>(path: string, options: RequestInit = {}): Promise<T> {
  const list = bases();
  const retryable = !options.method || options.method === "GET";
  const headers = new Headers(options.headers || {});
  if (!headers.has("Content-Type") && !(options.body instanceof FormData)) {
    headers.set("Content-Type", "application/json");
  }
  const method = (options.method || "GET").toUpperCase();
  // بعد إعادة تشغيل التطبيق قد تبقى الكوكيز بينما رمز CSRF مفقود من التخزين؛
  // نطلبه أولاً حتى لا تُرفض طلبات الاعتماد/الحفظ بـ 403.
  if (!["GET", "HEAD", "OPTIONS"].includes(method) && !getCsrfToken()) {
    try {
      const csrfRes = await fetchWithTimeout(`${list[0]}/api/auth/csrf`, {
        credentials: "include", cache: "no-store",
      });
      const csrfBody = (await csrfRes.json()) as { csrf_token?: string };
      if (csrfBody.csrf_token) setCsrfToken(csrfBody.csrf_token);
    } catch {
      /* يُتابع الطلب؛ الخادم يقرر */
    }
  }
  for (const [name, value] of Object.entries(authHeaders())) headers.set(name, value);
  const token = getAccessToken();
  if (token && !headers.has("Authorization")) headers.set("Authorization", `Bearer ${token}`);

  let res: Response | null = null;
  let usedBase = "";
  let lastError: unknown = null;
  for (const base of list) {
    for (let attempt = 0; attempt < (retryable ? 2 : 1); attempt += 1) {
      try {
        res = await fetchWithTimeout(`${base}${path}`, {
          ...options,
          headers,
          credentials: "include",
          cache: "no-store",
        });
        usedBase = base;
        markReachable(true);
        break;
      } catch (err) {
        lastError = err;
        if (attempt === 0 && retryable) await sleep(800);
      }
    }
    if (res) break;
  }
  if (!res) throw lastError instanceof Error ? lastError : new Error("تعذّر الاتصال بالخادم.");

  if (res.status === 401 && path !== "/api/auth/login" && path !== "/api/auth/refresh") {
    const refreshed = await refreshSession(usedBase);
    if (refreshed) {
      const retryHeaders = new Headers(headers);
      for (const [name, value] of Object.entries(authHeaders())) retryHeaders.set(name, value);
      const access = getAccessToken();
      if (access) retryHeaders.set("Authorization", `Bearer ${access}`);
      try {
        const retry = await fetchWithTimeout(`${usedBase}${path}`, {
          ...options, headers: retryHeaders, credentials: "include", cache: "no-store",
        });
        if (retry.status !== 401) res = retry;
        else { logout(); window.location.href = routePath("/"); }
      } catch {
        // شبكة غير مستقرة: لا نُخرج المستخدم.
      }
    } else if (!getRefreshToken()) {
      logout();
      window.location.href = routePath("/");
    }
  }

  if (res.status === 403 && res.headers.get("x-must-change-password") === "true") {
    if (!isCurrentPath("/change-password")) window.location.href = routePath("/change-password");
  }
  const raw = await res.text();
  let body: unknown = {};
  try { body = raw ? JSON.parse(raw) : {}; } catch { body = {}; }
  if (!res.ok) {
    const detail = (body as { detail?: unknown })?.detail;
    throw new Error(detailMessage(detail) || `حدث خطأ في الطلب (${res.status})`);
  }
  return body as T;
}

// ---------------- المصادقة ----------------
export async function apiLogin(username: string, password: string, totp_code?: string) {
  const res = await request<LoginResponse>("/api/auth/login", {
    method: "POST",
    body: JSON.stringify({ username, password, ...(totp_code ? { totp_code } : {}) }),
  });
  if (res.user && !res.totp_required && !res.totp_setup_required) saveSession(res);
  return res;
}

export async function getMe(): Promise<User> {
  return request<User>("/api/auth/me");
}

export async function changePassword(current_password: string, new_password: string): Promise<User> {
  return request<User>("/api/auth/change-password", {
    method: "POST", body: JSON.stringify({ current_password, new_password }),
  });
}

// ---------------- الحلاق ----------------
export async function getBarberDashboard() {
  return request<{ stats: Record<string, number>; recent: ServiceItem[]; pending_count: number }>("/api/barber/dashboard");
}
export async function getBarberEmployees(search?: string): Promise<Employee[]> {
  return request<Employee[]>(`/api/barber/employees${search ? `?search=${encodeURIComponent(search)}` : ""}`);
}
export async function searchEmployee(code: string): Promise<Employee> {
  return request<Employee>(`/api/barber/employees/search?code=${encodeURIComponent(code)}`);
}
export async function getBarberOptions(): Promise<Options> {
  return request<Options>("/api/barber/options");
}
export async function getMyServices(): Promise<ServiceItem[]> {
  return request<ServiceItem[]>("/api/barber/services?limit=1000");
}
export async function submitService(payload: {
  employee_code: string;
  amount: number;
  service_type?: string;
  note?: string;
  employee_name?: string;
  department?: string;
  company?: string;
}): Promise<ServiceItem> {
  return request<ServiceItem>("/api/barber/services", {
    method: "POST", body: JSON.stringify(payload),
  });
}
export async function updateMyService(id: number, payload: {
  employee_code?: string;
  amount?: number;
  service_type?: string;
  note?: string;
}): Promise<ServiceItem> {
  return request<ServiceItem>(`/api/barber/services/${id}`, {
    method: "PUT", body: JSON.stringify(payload),
  });
}

export async function deleteMyService(id: number): Promise<void> {
  await request(`/api/barber/services/${id}`, { method: "DELETE" });
}

export async function getBarberNotifications(): Promise<Notice[]> {
  return request<Notice[]>("/api/barber/notifications");
}
export async function markNoticeRead(id: number): Promise<void> {
  await request(`/api/barber/notifications/${id}/read`, { method: "POST" });
}

// ---------------- الإدارة ----------------
export async function getAdminBarbers(): Promise<User[]> {
  return request<User[]>("/api/admin/barbers");
}
export async function addBarber(payload: {
  username: string; full_name: string; password: string; barber_code: string;
}) {
  return request<User>("/api/admin/barbers", { method: "POST", body: JSON.stringify(payload) });
}
export async function updateBarber(id: string, payload: Record<string, unknown>) {
  return request<User>(`/api/admin/barbers/${id}`, { method: "PUT", body: JSON.stringify(payload) });
}
export async function deleteBarber(id: string) {
  return request(`/api/admin/barbers/${id}`, { method: "DELETE" });
}

export async function getAdminUsers(): Promise<User[]> {
  return request<User[]>("/api/admin/users");
}
export async function addAdminUser(payload: Record<string, unknown>) {
  return request<User>("/api/admin/users", { method: "POST", body: JSON.stringify(payload) });
}
export async function updateAdminUser(id: string, payload: Record<string, unknown>) {
  return request<User>(`/api/admin/users/${id}`, { method: "PUT", body: JSON.stringify(payload) });
}
export async function deleteAdminUser(id: string) {
  return request(`/api/admin/users/${id}`, { method: "DELETE" });
}
export async function reset2fa(id: string) {
  return request(`/api/admin/users/${id}/reset-2fa`, { method: "POST" });
}

export async function getAdminEmployees(search?: string): Promise<Employee[]> {
  return request<Employee[]>(`/api/admin/employees${search ? `?search=${encodeURIComponent(search)}` : ""}`);
}
export async function addEmployee(payload: Record<string, unknown>) {
  return request("/api/admin/employees", { method: "POST", body: JSON.stringify(payload) });
}
export async function updateEmployee(id: number, payload: Record<string, unknown>) {
  return request(`/api/admin/employees/${id}`, { method: "PUT", body: JSON.stringify(payload) });
}
export async function deleteEmployee(id: number) {
  return request(`/api/admin/employees/${id}`, { method: "DELETE" });
}
export async function importEmployees(file: File) {
  const form = new FormData();
  form.append("file", file);
  return request<{ ok: boolean; received: number; created: number; updated: number; skipped: unknown[] }>(
    "/api/admin/employees/import", { method: "POST", body: form }
  );
}
export async function getAdminOptions(): Promise<Options> {
  return request<Options>("/api/admin/options");
}

export async function getPendingServices(): Promise<ServiceItem[]> {
  return request<ServiceItem[]>("/api/admin/pending");
}
export async function reviewService(
  id: number, status: "approved" | "rejected", note?: string, notify_sms = true,
) {
  return request(`/api/admin/services/${id}/review`, {
    method: "POST", body: JSON.stringify({ status, note, notify_sms }),
  });
}
export async function reviewServicesBatch(
  ids: number[], status: "approved" | "rejected", notify_sms = true,
): Promise<{ ok: boolean; results: Array<{ id: number; ok: boolean; status?: string; error?: string }> }> {
  return request("/api/admin/services/review-batch", {
    method: "POST", body: JSON.stringify({ ids, status, notify_sms }),
  });
}

export interface SmsSettings {
  enabled: boolean;
  provider: string;
  api_url: string;
  api_key_set: boolean;
  sender: string;
  approved_template: string;
  payment_template: string;
}

export interface SmsMessage {
  id: number;
  employee_code: string;
  employee_name: string | null;
  phone: string | null;
  body: string;
  status: "pending" | "sent" | "failed" | "no_phone";
  provider: string | null;
  attempts: number;
  error: string | null;
  service_id: number | null;
  payment_id: number | null;
  created_at: string;
  sent_at: string | null;
}

export async function getSmsSettings(): Promise<SmsSettings> {
  return request<SmsSettings>("/api/admin/sms-settings");
}
export async function updateSmsSettings(payload: Partial<SmsSettings> & { api_key?: string; enabled?: boolean }) {
  return request<SmsSettings>("/api/admin/sms-settings", {
    method: "PUT", body: JSON.stringify(payload),
  });
}
export async function getSmsMessages(status?: string): Promise<SmsMessage[]> {
  const query = status && status !== "all" ? `?status=${status}` : "";
  return request<SmsMessage[]>(`/api/admin/sms-messages${query}`);
}
export async function markSmsSent(id: number) {
  return request(`/api/admin/sms-messages/${id}/mark-sent`, { method: "POST" });
}
export async function resendSms(id: number) {
  return request<{ sent: number; failed: number }>(`/api/admin/sms-messages/${id}/resend`, { method: "POST" });
}

export interface AccountRow {
  employee_id: number;
  employee_code: string;
  name: string;
  company_name: string | null;
  department_name: string | null;
  phone: string | null;
  charged: number;
  paid: number;
  balance: number;
}
export interface AccountsResponse {
  month: string;
  totals: { charged: number; paid: number; balance: number; employees: number };
  items: AccountRow[];
}
export async function getAccounts(month?: string, search?: string): Promise<AccountsResponse> {
  const params = new URLSearchParams();
  if (month) params.set("month", month);
  if (search) params.set("search", search);
  const query = params.toString();
  return request<AccountsResponse>(`/api/admin/accounts${query ? `?${query}` : ""}`);
}
export interface EmployeePayment {
  id: number;
  employee_id: number;
  employee_code: string;
  employee_name: string;
  amount: number;
  note: string | null;
  month: string;
  paid_at: string;
}
export async function getEmployeePayments(employeeId: number, month?: string) {
  return request<{
    employee: { id: number; employee_code: string; name: string; phone: string | null };
    summary: { month: string; charged: number; paid: number; balance: number };
    items: EmployeePayment[];
  }>(`/api/admin/employees/${employeeId}/payments${month ? `?month=${month}` : ""}`);
}
export async function addEmployeePayment(
  employeeId: number, payload: { amount: number; note?: string; month?: string; notify_sms?: boolean },
) {
  return request<{ ok: boolean; payment: EmployeePayment; summary: { charged: number; paid: number; balance: number } }>(
    `/api/admin/employees/${employeeId}/payments`,
    { method: "POST", body: JSON.stringify(payload) },
  );
}
export async function deletePayment(id: number) {
  return request(`/api/admin/payments/${id}`, { method: "DELETE" });
}

export interface EmployeeRequest {
  id: number;
  service_id: number | null;
  created_by: string;
  employee_code: string;
  name: string;
  job_title?: string | null;
  department?: string | null;
  company?: string | null;
  note?: string | null;
  status: string;
  created_at: string;
}
export async function getNewEmployees(): Promise<EmployeeRequest[]> {
  return request<EmployeeRequest[]>("/api/admin/new-employees");
}
export async function reviewEmployeeRequest(id: number, status: "approved" | "rejected") {
  return request(`/api/admin/new-employees/${id}/review`, {
    method: "POST", body: JSON.stringify({ status }),
  });
}
export async function getAdminNotifications(): Promise<Notice[]> {
  return request<Notice[]>("/api/admin/notifications");
}
export async function markAdminNoticeRead(id: number) {
  return request(`/api/admin/notifications/${id}/read`, { method: "POST" });
}

// ---------------- التقارير ----------------
export interface ReportFilters {
  from?: string;
  to?: string;
  barber_code?: string;
  status?: string;
  service_type?: string;
  employee_code?: string;
}

function queryOf(filters: ReportFilters): string {
  const params = new URLSearchParams();
  Object.entries(filters).forEach(([key, value]) => {
    if (value && value !== "all") params.set(key, value);
  });
  const query = params.toString();
  return query ? `?${query}` : "";
}

export async function getReportAll(filters: ReportFilters): Promise<ReportItem[]> {
  return request<ReportItem[]>(`/api/admin/reports/all${queryOf(filters)}`);
}
export async function getReportSummary(filters: ReportFilters): Promise<ReportSummary> {
  return request<ReportSummary>(`/api/admin/reports/summary${queryOf(filters)}`);
}
export async function getReportBarbers(): Promise<Array<{ barber_code: string; barber_name: string }>> {
  return request("/api/admin/reports/barbers");
}

// ---------------- المزامنة والعمل دون إنترنت ----------------
export interface SyncSnapshot {
  version: number;
  built_at: string;
  employees: Employee[];
  service_types: string[];
  departments: string[];
  companies: string[];
  services: ServiceItem[];
}

export interface SyncOperation {
  op_id: string;
  kind: "service.create" | "service.update" | "service.delete" | "service.review" | "employee.create";
  entity_id?: string | null;
  payload: Record<string, unknown>;
}

export async function getSyncSnapshot(): Promise<SyncSnapshot> {
  return request<SyncSnapshot>("/api/sync/snapshot");
}

export async function postSyncOperations(operations: SyncOperation[]) {
  return request<{
    ok: boolean; applied: number; skipped: number; errors: Array<{ op_id: string; error: string }>;
  }>("/api/sync/operations", {
    method: "POST", body: JSON.stringify({ operations }),
  });
}

export function canManage(user: User | null): boolean {
  return Boolean(user && (user.role === "admin" || user.role === "supervisor") && canDo(user, "add"));
}
