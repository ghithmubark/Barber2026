"use client";

/** التخزين المحلي المشفّر والعمل دون إنترنت — بنفس آلية تطبيق رحلات السائقين. */

import {
  getSyncSnapshot, postSyncOperations,
  type Employee, type ServiceItem, type SyncOperation, type SyncSnapshot, type User,
} from "@/lib/api";

const encoder = new TextEncoder();
const decoder = new TextDecoder();
const ITERATIONS = 600_000;
const DEK_SESSION_KEY = "salon_dek_session";
const DEK_USER_KEY = "salon_dek_user";

function b64(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

function unb64(value: string): Uint8Array {
  const binary = atob(value);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

function metaKey(username: string): string { return `salon_pin_meta_${username}`; }
function snapshotKey(username: string): string { return `salon_snapshot_enc_${username}`; }
function servicesKey(username: string): string { return `salon_services_enc_${username}`; }
function opsKey(username: string): string { return `salon_ops_enc_${username}`; }

async function deriveKey(pin: string, salt: Uint8Array): Promise<CryptoKey> {
  const base = await crypto.subtle.importKey("raw", encoder.encode(pin), "PBKDF2", false, ["deriveKey"]);
  return crypto.subtle.deriveKey(
    { name: "PBKDF2", salt: salt as BufferSource, iterations: ITERATIONS, hash: "SHA-256" },
    base,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"],
  );
}

async function aesEncrypt(key: CryptoKey, plain: string): Promise<string> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const cipher = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv: iv as BufferSource }, key, encoder.encode(plain),
  );
  return JSON.stringify({ iv: b64(iv), ct: b64(new Uint8Array(cipher)) });
}

async function aesDecrypt(key: CryptoKey, payload: string): Promise<string> {
  const data = JSON.parse(payload) as { iv: string; ct: string };
  const plain = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv: unb64(data.iv) as BufferSource }, key,
    unb64(data.ct) as BufferSource,
  );
  return decoder.decode(plain);
}

function sessionDek(): CryptoKey | null {
  const raw = sessionStorage.getItem(DEK_SESSION_KEY);
  const user = sessionStorage.getItem(DEK_USER_KEY);
  if (!raw || !user) return null;
  if (raw.startsWith("imported:")) return null;
  return null;
}

async function importDek(): Promise<CryptoKey | null> {
  const raw = sessionStorage.getItem(DEK_SESSION_KEY);
  if (!raw) return null;
  return crypto.subtle.importKey("raw", unb64(raw) as BufferSource, "AES-GCM", false, ["encrypt", "decrypt"]);
}

export function hasLocalPin(username: string): boolean {
  try { return Boolean(localStorage.getItem(metaKey(username))); } catch { return false; }
}

export function vaultUnlocked(): boolean {
  try { return Boolean(sessionStorage.getItem(DEK_SESSION_KEY)); } catch { return false; }
}

export async function setLocalPin(username: string, pin: string): Promise<void> {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const dek = crypto.getRandomValues(new Uint8Array(32));
  const pinKey = await deriveKey(pin, salt);
  const wrapped = await aesEncrypt(pinKey, b64(dek));
  localStorage.setItem(metaKey(username), JSON.stringify({ salt: b64(salt), wrapped, version: 2 }));
  sessionStorage.setItem(DEK_SESSION_KEY, b64(dek));
  sessionStorage.setItem(DEK_USER_KEY, username);
}

export async function unlockWithPin(username: string, pin: string): Promise<boolean> {
  try {
    const meta = JSON.parse(localStorage.getItem(metaKey(username)) || "") as { salt: string; wrapped: string };
    const pinKey = await deriveKey(pin, unb64(meta.salt));
    const raw = await aesDecrypt(pinKey, meta.wrapped);
    sessionStorage.setItem(DEK_SESSION_KEY, raw);
    sessionStorage.setItem(DEK_USER_KEY, username);
    return true;
  } catch {
    return false;
  }
}

export function lockVault(): void {
  sessionStorage.removeItem(DEK_SESSION_KEY);
  sessionStorage.removeItem(DEK_USER_KEY);
}

async function encryptValue<T>(value: T): Promise<string> {
  const key = await importDek();
  if (!key) throw new Error("الخزنة المحلية مقفلة.");
  return aesEncrypt(key, JSON.stringify(value));
}

async function decryptValue<T>(payload: string | null): Promise<T | null> {
  if (!payload) return null;
  const key = await importDek();
  if (!key) return null;
  try {
    return JSON.parse(await aesDecrypt(key, payload)) as T;
  } catch {
    return null;
  }
}

export async function loadLocalSnapshot(username: string): Promise<SyncSnapshot | null> {
  return decryptValue<SyncSnapshot>(localStorage.getItem(snapshotKey(username)));
}

export async function storeLocalSnapshot(username: string, snapshot: SyncSnapshot | null): Promise<void> {
  if (!snapshot) return;
  localStorage.setItem(snapshotKey(username), await encryptValue(snapshot));
}

export async function loadLocalServices(username: string): Promise<ServiceItem[]> {
  return (await decryptValue<ServiceItem[]>(localStorage.getItem(servicesKey(username)))) || [];
}

export async function storeLocalServices(username: string, services: ServiceItem[]): Promise<void> {
  localStorage.setItem(servicesKey(username), await encryptValue(services));
}

export async function listPendingOps(username: string): Promise<SyncOperation[]> {
  return (await decryptValue<SyncOperation[]>(localStorage.getItem(opsKey(username)))) || [];
}

export async function queueOp(username: string, op: SyncOperation): Promise<void> {
  const ops = await listPendingOps(username);
  ops.push(op);
  localStorage.setItem(opsKey(username), await encryptValue(ops));
}

export async function replaceOps(username: string, ops: SyncOperation[]): Promise<void> {
  localStorage.setItem(opsKey(username), await encryptValue(ops));
}

export async function updateQueuedOp(
  username: string, entityId: string, payload: Record<string, unknown>,
): Promise<void> {
  const ops = await listPendingOps(username);
  const updated = ops.map((op) =>
    op.entity_id === entityId
      ? { ...op, payload: { ...op.payload, ...payload } }
      : op,
  );
  await replaceOps(username, updated);
}

export async function removeQueuedOps(username: string, entityId: string): Promise<void> {
  const ops = await listPendingOps(username);
  await replaceOps(username, ops.filter((op) => op.entity_id !== entityId));
}

export async function pendingOperations(username: string): Promise<SyncOperation[]> {
  return listPendingOps(username);
}

export function newOpId(): string {
  return `op-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

export async function refreshSnapshot(username: string): Promise<SyncSnapshot | null> {
  const snapshot = await getSyncSnapshot();
  await storeLocalSnapshot(username, snapshot);
  const services = snapshot.services.filter((s) => s.barber_name_snapshot || s.barber_id);
  await storeLocalServices(username, services);
  return snapshot;
}

export async function syncNow(username: string): Promise<{
  applied: number; skipped: number; errors: Array<{ op_id: string; error: string }>;
}> {
  const ops = await listPendingOps(username);
  if (ops.length === 0) {
    await refreshSnapshot(username).catch(() => {});
    return { applied: 0, skipped: 0, errors: [] };
  }
  const result = await postSyncOperations(ops);
  const failedIds = new Set((result.errors || []).map((e) => e.op_id));
  await replaceOps(username, ops.filter((op) => failedIds.has(op.op_id)));
  if ((result.errors || []).length === 0) {
    await refreshSnapshot(username).catch(() => {});
  }
  return result;
}

export function pendingOpCount(): number {
  const key = Object.keys(localStorage).find((k) => k.startsWith("salon_ops_enc_"));
  return key ? 1 : 0; // العدد الحقيقي يُقرأ من listPendingOps
}

export function localEmployeeLookup(snapshot: SyncSnapshot | null, code: string): Employee | null {
  if (!snapshot) return null;
  return snapshot.employees.find((e) => e.employee_code === code) || null;
}

export function makeLocalService(payload: {
  employee_code: string; amount: number; service_type: string; note?: string;
  employee_name?: string; department?: string; company?: string;
}, user: User): { service: ServiceItem; op: SyncOperation } {
  const opId = newOpId();
  const number = `LOCAL-${Date.now().toString().slice(-8)}`;
  const service: ServiceItem = {
    id: -Date.now(),
    service_number: number,
    barber_id: user.id,
    barber_code_snapshot: user.barber_code || user.username,
    barber_name_snapshot: user.full_name,
    employee_id: null,
    employee_code: payload.employee_code,
    employee_name_snapshot: payload.employee_name || null,
    department_snapshot: payload.department || null,
    company_snapshot: payload.company || null,
    service_type: payload.service_type,
    amount: payload.amount,
    note: payload.note || null,
    status: "pending",
    needs_review: !payload.employee_name,
    submitted_at: new Date().toISOString(),
    decided_at: null,
    decided_note: null,
  };
  const op: SyncOperation = {
    op_id: opId,
    kind: "service.create",
    entity_id: number,
    payload: {
      employee_code: payload.employee_code,
      amount: payload.amount,
      service_type: payload.service_type,
      note: payload.note || null,
      employee_name: payload.employee_name || null,
      department: payload.department || null,
      company: payload.company || null,
      service_number: number,
      submitted_at: service.submitted_at,
    },
  };
  return { service, op };
}
