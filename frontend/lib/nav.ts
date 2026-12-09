import { canDo, type UserLike } from "@/lib/permissions";

export function routePath(p: string): string {
  if (!p.startsWith("/")) return p;
  if (process.env.NODE_ENV === "development") return p;
  const q = p.indexOf("?");
  const base = q === -1 ? p : p.slice(0, q);
  const query = q === -1 ? "" : p.slice(q);
  if (base === "/" || base.endsWith(".html")) return p;
  return base + "/index.html" + query;
}

export function isCurrentPath(p: string): boolean {
  if (typeof window === "undefined") return false;
  const clean = (value: string) => {
    const q = value.indexOf("?");
    const base = q === -1 ? value : value.slice(0, q);
    return base.replace(/\/index\.html$/, "").replace(/\/+$/, "") || "/";
  };
  return clean(window.location.pathname) === clean(p);
}

export function homeForRole(role?: string, user?: UserLike | null): string {
  if (role === "barber") return "/dashboard";
  if (role === "supervisor" && user && canDo(user, "add")) return "/approvals";
  if (role === "viewer") return "/reports";
  return "/reports";
}
