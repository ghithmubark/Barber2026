"use client";

import { useEffect, useRef, useState } from "react";
import { getStoredUser, type User } from "@/lib/api";
import { hasServerSession } from "@/lib/session";
import { homeForRole, isCurrentPath, routePath } from "@/lib/nav";

type Role = "barber" | "supervisor" | "admin" | "viewer";

export function useAuthGuard(roles?: Role[]): User | null {
  const [user, setUser] = useState<User | null>(null);
  const [ready, setReady] = useState(false);
  const redirected = useRef(false);

  useEffect(() => {
    let current = getStoredUser();
    if (!hasServerSession()) {
      // جلسة الخادم هي المرجع على الويب؛ بيانات localStorage القديمة لا تكفي.
      try { window.localStorage.removeItem("user"); } catch {}
      current = null;
    }
    setUser(current);
    setReady(true);
    const onStorage = (event: StorageEvent) => {
      if (event.key === "user") setUser(getStoredUser());
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, []);

  useEffect(() => {
    if (!ready || redirected.current) return;
    if (!user) {
      if (isCurrentPath("/")) return;
      redirected.current = true;
      window.location.assign(routePath("/"));
      return;
    }
    if (user.must_change_password && !isCurrentPath("/change-password")) {
      redirected.current = true;
      window.location.assign(routePath("/change-password"));
      return;
    }
    if (roles && !roles.includes(user.role as Role)) {
      const target = homeForRole(user.role, user);
      if (isCurrentPath(target)) return;
      redirected.current = true;
      window.location.assign(routePath(target));
    }
  }, [ready, user, roles]);

  return user;
}
