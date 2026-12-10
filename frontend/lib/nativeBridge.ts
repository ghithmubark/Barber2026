"use client";

import { registerPlugin } from "@capacitor/core";

/** الجسر الأصلي المحدود في Android: طباعة، مشاركة، فتح ملف، تنبيه. */
interface SalonNativePlugin {
  canPrint(): Promise<{ value: boolean }>;
  printHtml(options: { jobName: string; html: string }): Promise<void>;
  openFile(options: { fileName: string; mime: string; base64: string }): Promise<void>;
  shareText(options: { subject: string; text: string }): Promise<void>;
  notify(options: { message: string }): Promise<void>;
  canSendSms(): Promise<{ value: boolean }>;
  listSmsSubscriptions(): Promise<{
    subscriptions: Array<{
      subscriptionId: number; simSlotIndex: number; carrierName: string; displayName: string; number: string;
    }>;
  }>;
  sendSms(options: { to: string; message: string; subscriptionId?: number }): Promise<{ ok: boolean }>;
}

export interface SmsSubscription {
  subscriptionId: number;
  simSlotIndex: number;
  carrierName: string;
  displayName: string;
  number: string;
}

const SalonNative = registerPlugin<SalonNativePlugin>("SalonNative");

function nativeAvailable(): boolean {
  try {
    return typeof window !== "undefined" && Boolean((window as { Capacitor?: { isNativePlatform?: () => boolean } }).Capacitor?.isNativePlatform?.());
  } catch {
    return false;
  }
}

export async function nativePrint(jobName: string, html: string): Promise<boolean> {
  if (!nativeAvailable()) return false;
  try {
    await SalonNative.printHtml({ jobName, html });
    return true;
  } catch {
    return false;
  }
}

export async function nativeShareText(subject: string, text: string): Promise<boolean> {
  if (!nativeAvailable()) return false;
  try {
    await SalonNative.shareText({ subject, text });
    return true;
  } catch {
    return false;
  }
}

export async function nativeOpenFile(fileName: string, mime: string, base64: string): Promise<boolean> {
  if (!nativeAvailable()) return false;
  try {
    await SalonNative.openFile({ fileName, mime, base64 });
    return true;
  } catch {
    return false;
  }
}

export async function nativeSendSms(
  to: string, message: string, subscriptionId?: number,
): Promise<{ ok: boolean; error?: string }> {
  if (!nativeAvailable()) return { ok: false, error: "التطبيق الأصلي غير متاح" };
  try {
    await SalonNative.sendSms({ to, message, ...(subscriptionId != null ? { subscriptionId } : {}) });
    return { ok: true };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : "تعذّر إرسال الرسالة" };
  }
}

export async function nativeListSmsSubscriptions(): Promise<SmsSubscription[]> {
  if (!nativeAvailable()) return [];
  try {
    const result = await SalonNative.listSmsSubscriptions();
    return result.subscriptions || [];
  } catch {
    return [];
  }
}

export async function nativeCanSendSms(): Promise<boolean> {
  if (!nativeAvailable()) return false;
  try {
    const result = await SalonNative.canSendSms();
    return Boolean(result.value);
  } catch {
    return false;
  }
}

export async function nativeNotify(message: string): Promise<void> {
  if (!nativeAvailable()) return;
  try {
    await SalonNative.notify({ message });
  } catch {
    /* اختياري */
  }
}
