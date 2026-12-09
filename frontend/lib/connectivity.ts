"use client";

import { useEffect, useState } from "react";

let lastReachable = 0;

export function markReachable(ok: boolean): void {
  if (ok) lastReachable = Date.now();
}

export function isOnlineNow(): boolean {
  return (typeof navigator !== "undefined" && navigator.onLine) || Date.now() - lastReachable < 90000;
}

export function useOnlineStatus(pollMs = 30000): boolean {
  const [online, setOnline] = useState(true);
  useEffect(() => {
    const update = () => setOnline(isOnlineNow());
    update();
    window.addEventListener("online", update);
    window.addEventListener("offline", update);
    const timer = window.setInterval(update, pollMs);
    return () => {
      window.removeEventListener("online", update);
      window.removeEventListener("offline", update);
      window.clearInterval(timer);
    };
  }, [pollMs]);
  return online;
}
