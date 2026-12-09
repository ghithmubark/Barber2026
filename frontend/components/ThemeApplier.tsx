"use client";

import { useEffect } from "react";
import { getStoredUser } from "@/lib/api";
import { applyTheme, savedTheme } from "@/lib/theme";

export default function ThemeApplier() {
  useEffect(() => {
    const apply = () => applyTheme(savedTheme(getStoredUser()?.username));
    apply();
    window.addEventListener("salon:theme-changed", apply);
    window.addEventListener("storage", apply);
    return () => {
      window.removeEventListener("salon:theme-changed", apply);
      window.removeEventListener("storage", apply);
    };
  }, []);
  return null;
}
