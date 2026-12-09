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
  sendSms(options: { to: string; message: string }): Promise<{ ok: boolean }>;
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

export async function nativeSendSms(to: string, message: string): Promise<boolean> {
  if (!nativeAvailable()) return false;
  try {
    await SalonNative.sendSms({ to, message });
    return true;
  } catch {
    return false;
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
