"use client";

import { useEffect } from "react";

/**
 * إشعار طبقة التحديث (OTA) بأن نسخة الويب أقلعت بنجاح.
 * إن لم يصل الإشعار خلال المهلة يعود التطبيق للنسخة السابقة تلقائياً.
 * لا يفعل شيئاً على الويب العادي.
 */
export default function NativeUpdater() {
  useEffect(() => {
    let cancelled = false;
    let listener: { remove: () => Promise<void> } | null = null;
    (async () => {
      try {
        const { Capacitor } = await import("@capacitor/core");
        if (!Capacitor.isNativePlatform()) return;
        const { CapacitorUpdater } = await import("@capgo/capacitor-updater");
        if (cancelled) return;
        await CapacitorUpdater.notifyAppReady();
        listener = await CapacitorUpdater.addListener("updateAvailable", (state) => {
          void (async () => {
            try {
              await CapacitorUpdater.next({ id: state.bundle.id });
              await CapacitorUpdater.reload();
            } catch {
              /* فشل التطبيق لا يُفشل التشغيل */
            }
          })();
        });
      } catch {
        /* لا نُفشل تشغيل التطبيق */
      }
    })();
    return () => {
      cancelled = true;
      if (listener) void listener.remove().catch(() => {});
    };
  }, []);
  return null;
}
