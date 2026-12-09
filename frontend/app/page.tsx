"use client";

import { useEffect, useState } from "react";
import { LockKeyhole, Scissors, ShieldCheck } from "lucide-react";
import qrcode from "qrcode-generator";
import { apiLogin, getStoredUser, type LoginResponse } from "@/lib/api";
import { hasServerSession } from "@/lib/session";
import { homeForRole, routePath } from "@/lib/nav";

type Phase = "signin" | "totp" | "setup";

export default function LoginPage() {
  const [phase, setPhase] = useState<Phase>("signin");
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [qr, setQr] = useState("");
  const [secret, setSecret] = useState("");
  const [recovery, setRecovery] = useState<string[]>([]);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    try { setUsername(window.localStorage.getItem("salon_last_username") || ""); } catch {}
    const user = getStoredUser();
    if (user && hasServerSession()) window.location.href = routePath(homeForRole(user.role, user));
  }, []);

  const finish = () => {
    const user = getStoredUser();
    window.location.href = routePath(user?.must_change_password ? "/change-password" : homeForRole(user?.role, user));
  };

  const showSetup = (data: LoginResponse) => {
    setSecret(data.totp_secret || "");
    setRecovery(data.totp_recovery_codes || []);
    if (data.totp_uri) {
      try {
        const qr = qrcode(0, "M");
        qr.addData(data.totp_uri);
        qr.make();
        setQr(qr.createDataURL(4, 2));
      } catch { setQr(""); }
    }
    setPhase("setup");
  };

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setError("");
    setBusy(true);
    try {
      const data = await apiLogin(username, password, code || undefined);
      if (data.totp_setup_required) { showSetup(data); return; }
      if (data.totp_required) { setPhase("totp"); return; }
      try { window.localStorage.setItem("salon_last_username", username); } catch {}
      finish();
    } catch (err) {
      setError(err instanceof Error ? err.message : "تعذّر تسجيل الدخول.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="login-shell">
      <div className="login-card">
        <div className="login-brand">
          <div className="login-logo"><Scissors size={30} /></div>
          <h1>نظام صالون الحلاقة</h1>
          <p>تسجيل الدخول للحلاقين والإدارة</p>
        </div>

        {error && <div className="alert danger">{error}</div>}

        {phase === "setup" && (
          <div className="qr-box">
            <div style={{ fontWeight: 800, marginBottom: 8 }}>تفعيل التحقق بخطوتين</div>
            <p style={{ fontSize: 12, color: "var(--muted)", margin: "0 0 10px" }}>
              امسح الرمز بتطبيق المصادقة ثم أدخل الرمز المكوّن من 6 أرقام.
            </p>
            {qr && <img src={qr} alt="QR" width={168} height={168} />}
            <div style={{ direction: "ltr", fontFamily: "monospace", fontSize: 12, marginTop: 8 }}>{secret}</div>
            {recovery.length > 0 && (
              <div className="recovery-codes">
                {recovery.map((item) => <code key={item}>{item}</code>)}
              </div>
            )}
          </div>
        )}

        <form onSubmit={submit} className="form-panel">
          <div className="field">
            <label>اسم المستخدم</label>
            <input
              className="input" autoComplete="username" value={username}
              onChange={(e) => setUsername(e.target.value)} required disabled={phase !== "signin"}
            />
          </div>
          {phase === "signin" ? (
            <div className="field">
              <label>كلمة المرور</label>
              <input
                className="input" type="password" autoComplete="current-password" value={password}
                onChange={(e) => setPassword(e.target.value)} required
              />
            </div>
          ) : (
            <div className="field">
              <label>رمز التحقق (6 أرقام)</label>
              <input
                className="input" inputMode="numeric" maxLength={10} value={code}
                onChange={(e) => setCode(e.target.value)} placeholder="٠٠٠٠٠٠" required autoFocus
              />
            </div>
          )}
          <button className="primary-btn" disabled={busy} style={{ justifyContent: "center" }}>
            {busy ? "جارٍ التحقق..." : phase === "signin" ? "تسجيل الدخول" : "تأكيد الرمز"}
          </button>
          {phase !== "signin" && (
            <button type="button" className="link-btn" onClick={() => { setPhase("signin"); setCode(""); setError(""); }}>
              العودة لتسجيل الدخول
            </button>
          )}
        </form>

        <div className="login-features">
          <span><LockKeyhole size={12} /> جلسات محمية</span>
          <span><ShieldCheck size={12} /> اعتماد المدير</span>
          <span>تقارير وتصدير</span>
        </div>
      </div>
    </div>
  );
}
