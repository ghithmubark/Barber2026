"use client";

import { useEffect, useMemo, useState } from "react";
import {
  BarChart3, Bell, CheckCircle2, ClipboardList, Home, LayoutDashboard,
  LogOut, Palette, PlusCircle, RefreshCw, Scissors, Settings, User as UserIcon,
  Users, Wifi, WifiOff,
} from "lucide-react";
import { getAdminNotifications, getBarberNotifications, logout, type User } from "@/lib/api";
import { useOnlineStatus } from "@/lib/connectivity";
import { isCurrentPath, routePath } from "@/lib/nav";
import { THEMES, savedTheme, saveTheme } from "@/lib/theme";
import { WEB_VERSION_LABEL } from "@/lib/appVersion";

interface NavItem {
  href: string;
  label: string;
  icon: React.ReactNode;
}

interface Props {
  user: User | null;
  title: string;
  subtitle?: string;
  actions?: React.ReactNode;
  children: React.ReactNode;
}

export default function AppShell({ user, title, subtitle, actions, children }: Props) {
  const online = useOnlineStatus();
  const [unread, setUnread] = useState(0);
  const [menuOpen, setMenuOpen] = useState(false);

  const role = user?.role || "";
  const items = useMemo<NavItem[]>(() => {
    if (role === "barber") {
      return [
        { href: "/dashboard", label: "الرئيسية", icon: <LayoutDashboard size={19} /> },
        { href: "/new", label: "عملية جديدة", icon: <PlusCircle size={19} /> },
        { href: "/services", label: "عملياتي", icon: <ClipboardList size={19} /> },
        { href: "/profile", label: "حسابي", icon: <UserIcon size={19} /> },
      ];
    }
    if (role === "viewer") {
      return [
        { href: "/reports", label: "التقارير", icon: <BarChart3 size={19} /> },
        { href: "/profile", label: "حسابي", icon: <UserIcon size={19} /> },
      ];
    }
    return [
      { href: "/approvals", label: "الاعتماد", icon: <CheckCircle2 size={19} /> },
      { href: "/reports", label: "التقارير", icon: <BarChart3 size={19} /> },
      { href: "/admin", label: "إدارة النظام", icon: <Settings size={19} /> },
      { href: "/profile", label: "حسابي", icon: <UserIcon size={19} /> },
    ];
  }, [role]);

  useEffect(() => {
    let alive = true;
    const load = async () => {
      try {
        const notes = role === "barber" ? await getBarberNotifications() : await getAdminNotifications();
        if (alive) setUnread(notes.filter((n) => !n.read_at).length);
      } catch {
        // الإشعارات غير حرجة
      }
    };
    if (user) void load();
    window.addEventListener("focus", load);
    return () => { alive = false; window.removeEventListener("focus", load); };
  }, [role, user?.id]);

  const cycleTheme = () => {
    const current = savedTheme(user?.username);
    const index = THEMES.findIndex((t) => t.key === current);
    const next = THEMES[(index + 1) % THEMES.length];
    saveTheme(next.key, user?.username);
    window.dispatchEvent(new Event("salon:theme-changed"));
  };

  const nav = (item: NavItem, bottom = false) => {
    const active = isCurrentPath(item.href);
    return (
      <a
        key={item.href}
        className={`${bottom ? "" : "nav-item"} ${active ? "active" : ""}`}
        href={routePath(item.href)}
      >
        {item.icon}
        <span>{item.label}</span>
        {item.href === "/approvals" && unread > 0 && <span className="nav-badge">{unread}</span>}
      </a>
    );
  };

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <div className="sidebar-brand">
          <div className="brand-icon"><Scissors size={22} /></div>
          <div>
            <div className="brand-title">صالون الحلاقة</div>
            <div className="brand-sub">نظام إدارة العمليات والاعتماد</div>
          </div>
        </div>
        <nav className="nav">
          {items.map((item) => nav(item))}
        </nav>
        <div className="sidebar-foot">
          <div>{user?.full_name || "—"}</div>
          <div style={{ opacity: .8 }}>{WEB_VERSION_LABEL} · {role === "barber" ? "حلاق" : role === "viewer" ? "مستعرض" : "إدارة"}</div>
        </div>
      </aside>

      <div className="main-content">
        <header className="topbar">
          <button className="icon-btn" onClick={() => setMenuOpen((v) => !v)} aria-label="القائمة" style={{ display: "none" }}>
            <Home size={18} />
          </button>
          <div>
            <div className="topbar-title">{title}</div>
            {subtitle && <div className="topbar-sub">{subtitle}</div>}
          </div>
          <div className="topbar-spacer" />
          <div className="top-actions">
            {actions}
            <span className={`chip-online ${online ? "" : "off"}`}>
              {online ? <Wifi size={13} /> : <WifiOff size={13} />}
              {online ? "متصل" : "غير متصل"}
            </span>
            <button className="icon-btn" onClick={cycleTheme} title="تغيير الثيم" aria-label="تغيير الثيم">
              <Palette size={17} />
            </button>
            <button
              className="icon-btn"
              onClick={() => { window.location.href = routePath(role === "barber" ? "/services" : "/approvals"); }}
              title="الإشعارات"
              aria-label="الإشعارات"
            >
              <Bell size={17} />
              {unread > 0 && <span className="nav-badge" style={{ position: "absolute", margin: "-18px 0 0 -8px" }}>{unread}</span>}
            </button>
            <button className="icon-btn" onClick={() => window.location.reload()} title="تحديث" aria-label="تحديث">
              <RefreshCw size={17} />
            </button>
            <button className="icon-btn" onClick={() => { logout(); window.location.href = routePath("/"); }} title="خروج" aria-label="خروج">
              <LogOut size={17} />
            </button>
          </div>
        </header>
        <main className="page-content">
          {menuOpen && (
            <div className="card" style={{ marginBottom: 12 }}>
              <div className="chips">{items.map((item) => nav(item))}</div>
            </div>
          )}
          {children}
        </main>
      </div>

      <nav className="bottom-nav">{items.slice(0, 4).map((item) => nav(item, true))}</nav>
    </div>
  );
}
