"use client";

import { useState } from "react";
import { KeyRound } from "lucide-react";
import AppShell from "@/components/AppShell";
import { changePassword, saveSession } from "@/lib/api";
import { useAuthGuard } from "@/lib/authGuard";
import { homeForRole, routePath } from "@/lib/nav";

export default function ChangePasswordPage() {
  const user = useAuthGuard();
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [confirm, setConfirm] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setError("");
    if (next.length < 10 || !/[A-Za-z\u0600-\u06FF]/.test(next) || !/\d/.test(next)) {
      setError("كلمة المرور يجب أن تكون 10 أحرف على الأقل وتحتوي حروفاً وأرقاماً.");
      return;
    }
    if (next !== confirm) { setError("تأكيد كلمة المرور غير مطابق."); return; }
    setBusy(true);
    try {
      const updated = await changePassword(current, next);
      try { window.localStorage.setItem("user", JSON.stringify(updated)); } catch {}
      saveSession({ user: updated });
      window.location.href = routePath(homeForRole(updated.role, updated));
    } catch (err) {
      setError(err instanceof Error ? err.message : "تعذّر تغيير كلمة المرور.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <AppShell user={user} title="تغيير كلمة المرور" subtitle="اختر كلمة مرور قوية قبل المتابعة">
      <div className="card" style={{ maxWidth: 560 }}>
        {user?.must_change_password && (
          <div className="alert warning">يجب تغيير كلمة المرور الافتراضية قبل استخدام النظام.</div>
        )}
        {error && <div className="alert danger">{error}</div>}
        <form className="form-panel" onSubmit={submit}>
          <div className="field">
            <label>كلمة المرور الحالية</label>
            <input className="input" type="password" value={current} onChange={(e) => setCurrent(e.target.value)} required />
          </div>
          <div className="field">
            <label>كلمة المرور الجديدة</label>
            <input className="input" type="password" value={next} onChange={(e) => setNext(e.target.value)} required />
            <span className="hint">10 أحرف على الأقل، حروف وأرقام.</span>
          </div>
          <div className="field">
            <label>تأكيد كلمة المرور</label>
            <input className="input" type="password" value={confirm} onChange={(e) => setConfirm(e.target.value)} required />
          </div>
          <button className="primary-btn" disabled={busy} style={{ justifyContent: "center" }}>
            <KeyRound size={15} /> {busy ? "جارٍ الحفظ..." : "حفظ كلمة المرور"}
          </button>
        </form>
      </div>
    </AppShell>
  );
}
