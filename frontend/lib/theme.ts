export type ThemeKey = "blue" | "green" | "purple" | "teal" | "rose" | "amber";

export const THEMES: Array<{ key: ThemeKey; label: string; color: string }> = [
  { key: "blue", label: "أزرق", color: "#1769e0" },
  { key: "green", label: "أخضر", color: "#0f9d68" },
  { key: "purple", label: "بنفسجي", color: "#7c3aed" },
  { key: "teal", label: "تركوازي", color: "#0e9aa7" },
  { key: "rose", label: "وردي", color: "#dc3e55" },
  { key: "amber", label: "ذهبي", color: "#c98213" },
];

export function savedTheme(username?: string): ThemeKey {
  if (typeof window === "undefined") return "blue";
  const key = username ? `salon_theme_${username}` : "salon_theme";
  const value = window.localStorage.getItem(key) as ThemeKey | null;
  return THEMES.some((t) => t.key === value) ? (value as ThemeKey) : "blue";
}

export function applyTheme(theme: ThemeKey): void {
  if (typeof document === "undefined") return;
  document.documentElement.dataset.theme = theme;
}

export function saveTheme(theme: ThemeKey, username?: string): void {
  if (typeof window === "undefined") return;
  const key = username ? `salon_theme_${username}` : "salon_theme";
  window.localStorage.setItem(key, theme);
  applyTheme(theme);
}
