"use client";

import { useState } from "react";
import { KeyRound, Palette } from "lucide-react";
import AppShell from "@/components/AppShell";
import { apiBase, type User } from "@/lib/api";
import { useAuthGuard } from "@/lib/authGuard";
import { routePath } from "@/lib/nav";
import { THEMES, saveTheme } from "@/lib/theme";

const ROLE_LABEL: Record<string, string> = {
  barber: "حلاق", supervisor: "مدير الصالون", admin: "مدير النظام", viewer: "مستعرض",
};

export default function ProfilePage() {
  const user = useAuthGuard();
  const [saved, setSaved] = useState(false);

  return (
    <AppShell user={user} title="حسابي" subtitle="معلومات الحساب والإعدادات">
      <div className="set-grid" style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(300px,1fr))", gap: 16 }}>
        <div className="card">
          <div className="section-head"><h3 className="section-title">بيانات الحساب</h3></div>
          <div className="detail-grid">
            <div className="detail-item"><div className="k">الاسم</div><div className="v">{user?.full_name}</div></div>
            <div className="detail-item"><div className="k">اسم المستخدم</div><div className="v">{user?.username}</div></div>
            <div className="detail-item"><div className="k">الدور</div><div className="v">{ROLE_LABEL[user?.role || ""] || user?.role}</div></div>
            <div className="detail-item"><div className="k">كود الحلاق</div><div className="v">{user?.barber_code || "—"}</div></div>
            <div className="detail-item"><div className="k">الشركة / الفرع</div><div className="v">{user?.company_name || user?.company_code || "—"}</div></div>
            <div className="detail-item"><div className="k">التحقق بخطوتين</div><div className="v">{user?.totp_enabled ? "مفعّل" : "غير مفعّل"}</div></div>
          </div>
          <div style={{ marginTop: 16 }}>
            <a className="secondary-btn" href={routePath("/change-password")}><KeyRound size={15} /> تغيير كلمة المرور</a>
          </div>
        </div>

        <div className="card">
          <div className="section-head"><h3 className="section-title"><Palette size={17} /> لون الواجهة</h3></div>
          <div className="chips">
            {THEMES.map((theme) => (
              <button
                key={theme.key}
                className="chip"
                onClick={() => {
                  saveTheme(theme.key, user?.username);
                  window.dispatchEvent(new Event("salon:theme-changed"));
                  setSaved(true);
                }}
                style={{ borderColor: theme.color }}
              >
                <span style={{ display: "inline-block", width: 9, height: 9, borderRadius: "50%", background: theme.color, marginInlineEnd: 6 }} />
                {theme.label}
              </button>
            ))}
          </div>
          {saved && <div className="alert success" style={{ marginTop: 10 }}>تم حفظ اللون.</div>}

          <div className="section-head" style={{ marginTop: 22 }}><h3 className="section-title">عنوان الخادم</h3></div>
          <input className="input" id="server-url" defaultValue={apiBase()} placeholder="https://salon-system.onrender.com" />
          <p style={{ color: "var(--muted)", fontSize: 12 }}>
            يُستخدم في تطبيق الجوال للاتصال بالخادم. يُحفظ على هذا الجهاز فقط.
          </p>
          <button className="secondary-btn" onClick={() => {
            const value = (document.getElementById("server-url") as HTMLInputElement)?.value || "";
            try { localStorage.setItem("salon_config", JSON.stringify({ server_url: value })); setSaved(true); } catch {}
          }}>حفظ العنوان</button>
        </div>
      </div>
    </AppShell>
  );
}
