"use client";

import { useEffect, useState } from "react";
import { CheckCircle2, Search, Send, Scissors } from "lucide-react";
import AppShell from "@/components/AppShell";
import {
  getBarberEmployees, getBarberOptions, searchEmployee, submitService, type Employee, type Options,
} from "@/lib/api";
import { useAuthGuard } from "@/lib/authGuard";
import { useOnlineStatus } from "@/lib/connectivity";
import {
  loadLocalServices, loadLocalSnapshot, localEmployeeLookup, makeLocalService,
  queueOp, storeLocalServices,
} from "@/lib/offlineStore";
import { routePath } from "@/lib/nav";

export default function NewServicePage() {
  const user = useAuthGuard(["barber"]);
  const online = useOnlineStatus();
  const [code, setCode] = useState("");
  const [amount, setAmount] = useState("");
  const [serviceType, setServiceType] = useState("حلاقة");
  const [note, setNote] = useState("");
  const [employeeName, setEmployeeName] = useState("");
  const [department, setDepartment] = useState("");
  const [company, setCompany] = useState("");
  const [found, setFound] = useState<Employee | null>(null);
  const [employees, setEmployees] = useState<Employee[]>([]);
  const [options, setOptions] = useState<Options>({ service_types: [], departments: [], companies: [], job_titles: [] });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [done, setDone] = useState<string>("");

  useEffect(() => {
    if (!user) return;
    void getBarberOptions().then(setOptions).catch(() => {});
    void getBarberEmployees().then(setEmployees).catch(() => {});
    void loadLocalSnapshot(user.username).then((snapshot) => {
      if (!snapshot) return;
      setOptions((prev) => ({
        service_types: prev.service_types.length ? prev.service_types : snapshot.service_types,
        departments: prev.departments.length ? prev.departments : snapshot.departments,
        companies: prev.companies.length ? prev.companies : snapshot.companies,
        job_titles: prev.job_titles,
      }));
    }).catch(() => {});
  }, [user?.id]);

  const lookup = async () => {
    setError("");
    const value = code.trim();
    if (!value) return;
    const local = employees.find((e) => e.employee_code === value);
    if (local) { setFound(local); return; }
    const snapshot = await loadLocalSnapshot(user?.username || "").catch(() => null);
    const offline = localEmployeeLookup(snapshot, value);
    if (offline) { setFound(offline); setEmployees((prev) => [...prev, offline]); return; }
    if (snapshot && !online) {
      setFound(null);
      setError("الموظف غير موجود في البيانات المحلية — يمكنك إدخال بياناته يدوياً وستُزامن عند الاتصال.");
      return;
    }
    try {
      const result = await searchEmployee(value);
      setFound(result);
    } catch (err) {
      setFound(null);
      setError(err instanceof Error ? err.message : "الموظف غير موجود — يمكنك إدخال بياناته يدوياً.");
    }
  };

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!user) return;
    setError("");
    if (!code.trim()) { setError("أدخل كود الموظف."); return; }
    const value = Number(amount);
    if (!Number.isFinite(value) || value < 0) { setError("أدخل مبلغاً صحيحاً."); return; }
    const payload = {
      employee_code: code.trim(),
      amount: value,
      service_type: serviceType,
      note: note || undefined,
      employee_name: found ? undefined : (employeeName || undefined),
      department: found ? undefined : (department || undefined),
      company: found ? undefined : (company || undefined),
    };
    setBusy(true);
    try {
      if (online) {
        try {
          const result = await submitService(payload);
          setDone(result.service_number);
        } catch (err) {
          if (!navigator.onLine) throw err;
          const username = user?.username || "";
          const { service, op } = makeLocalService(payload, user);
          await queueOp(username, op);
          await storeLocalServices(username, [...(await loadLocalServices(username)), service]);
          setDone(`${service.service_number} (محلي — سيُزامن عند الاتصال)`);
        }
      } else {
        const username = user?.username || "";
        const { service, op } = makeLocalService(payload, user);
        await queueOp(username, op);
        await storeLocalServices(username, [...(await loadLocalServices(username)), service]);
        setDone(`${service.service_number} (محلي — سيُزامن عند الاتصال)`);
      }
      setCode(""); setAmount(""); setNote(""); setFound(null); setEmployeeName("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "تعذّر إرسال العملية.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <AppShell user={user} title="عملية حلاقة جديدة" subtitle="أدخل كود الموظف والمبلغ ثم أرسل للاعتماد">
      {done && (
        <div className="alert success">
          <CheckCircle2 size={16} /> تم إرسال العملية <strong>{done}</strong> إلى مدير الصالون لاعتمادها.
          <div style={{ marginTop: 8, display: "flex", gap: 8 }}>
            <a className="secondary-btn btn-sm" href={routePath("/services")}>عرض عملياتي</a>
            <button className="link-btn" onClick={() => setDone("")}>إضافة عملية أخرى</button>
          </div>
        </div>
      )}
      {error && <div className="alert danger">{error}</div>}

      <div className="form-panel">
        <div className="field">
          <label>كود الموظف *</label>
          <div style={{ display: "flex", gap: 8 }}>
            <input
              className="input" value={code} placeholder="مثال: 80045"
              onChange={(e) => { setCode(e.target.value); setFound(null); }}
              onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); void lookup(); } }}
              list="salon-employee-codes"
            />
            <datalist id="salon-employee-codes">
              {employees.slice(0, 500).map((e) => <option key={e.id} value={e.employee_code}>{e.name}</option>)}
            </datalist>
            <button type="button" className="secondary-btn" onClick={() => void lookup()}><Search size={16} /> بحث</button>
          </div>
          <span className="hint">ابحث بالكود أو اختر من القائمة. إذا كان الكود غير موجود سيُرسل كطلب موظف جديد للمدير.</span>
        </div>

        {found && (
          <div className="lookup-box">
            <strong>{found.name}</strong>
            <div style={{ color: "var(--muted)", fontSize: 12 }}>
              {found.department_name || "—"} · {found.company_name || "—"} · {found.job_title || "—"}
            </div>
          </div>
        )}

        {!found && code.trim() && (
          <div className="form-grid card" style={{ background: "var(--primary-soft)" }}>
            <div className="field">
              <label>اسم الموظف (اختياري)</label>
              <input className="input" value={employeeName} onChange={(e) => setEmployeeName(e.target.value)} />
            </div>
            <div className="field">
              <label>الإدارة</label>
              <input className="input" value={department} onChange={(e) => setDepartment(e.target.value)} list="salon-departments" />
              <datalist id="salon-departments">{options.departments.map((d) => <option key={d} value={d} />)}</datalist>
            </div>
            <div className="field full">
              <label>الشركة</label>
              <input className="input" value={company} onChange={(e) => setCompany(e.target.value)} list="salon-companies" />
              <datalist id="salon-companies">{options.companies.map((d) => <option key={d} value={d} />)}</datalist>
            </div>
          </div>
        )}

        <div className="form-grid">
          <div className="field">
            <label>المبلغ *</label>
            <input
              className="input" type="number" min="0" step="0.01" value={amount}
              onChange={(e) => setAmount(e.target.value)} placeholder="0.00" required
            />
          </div>
          <div className="field">
            <label>نوع الخدمة</label>
            <select className="select" value={serviceType} onChange={(e) => setServiceType(e.target.value)}>
              {(options.service_types.length ? options.service_types : ["حلاقة", "ذقن", "حلاقة وذقن", "عناية", "أخرى"]).map((type) => (
                <option key={type} value={type}>{type}</option>
              ))}
            </select>
          </div>
          <div className="field full">
            <label>ملاحظة (اختياري)</label>
            <textarea className="textarea" value={note} onChange={(e) => setNote(e.target.value)} placeholder="أي تفاصيل إضافية..." />
          </div>
        </div>

        <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
          <button className="primary-btn" disabled={busy || !code.trim() || !amount} onClick={submit}>
            <Send size={16} /> {busy ? "جارٍ الإرسال..." : "إرسال للاعتماد"}
          </button>
          <span style={{ color: "var(--muted)", fontSize: 12 }}><Scissors size={13} /> ستبقى العملية بانتظار موافقة المدير.</span>
        </div>
      </div>
    </AppShell>
  );
}
