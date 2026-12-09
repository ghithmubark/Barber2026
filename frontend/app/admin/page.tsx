"use client";

import { useEffect, useMemo, useState } from "react";
import { Pencil, RefreshCw, Trash2, UserPlus, Users, X } from "lucide-react";
import AppShell from "@/components/AppShell";
import {
  addAdminUser, addBarber, addEmployee, addEmployeePayment, deleteAdminUser, deleteBarber,
  deleteEmployee, getAccounts, getAdminBarbers, getAdminEmployees, getAdminOptions,
  getAdminUsers, getEmployeePayments, getSmsMessages, getSmsSettings, importEmployees,
  markSmsSent, resendSms, reset2fa, updateAdminUser, updateBarber, updateEmployee,
  updateSmsSettings,
  type AccountRow, type AccountsResponse, type Employee, type EmployeePayment, type Options,
  type SmsMessage, type SmsSettings, type User,
} from "@/lib/api";
import { useAuthGuard } from "@/lib/authGuard";
import { nativeSendSms } from "@/lib/nativeBridge";

type Tab = "barbers" | "employees" | "users" | "sms" | "accounts";

const now = new Date();
const CURRENT_MONTH = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;

const SMS_STATUS_LABEL: Record<string, string> = {
  sent: "ط£ظڈط±ط³ظ„طھ", pending: "ط¨ط§ظ†طھط¸ط§ط± ط§ظ„ط¥ط±ط³ط§ظ„", failed: "ظپط´ظ„طھ", no_phone: "ط¨ظ„ط§ ط±ظ‚ظ… ظ‡ط§طھظپ",
};
type EditTarget =
  | { type: "barber"; item: User }
  | { type: "employee"; item: Employee }
  | { type: "user"; item: User }
  | null;

const PAGE_SIZES = [10, 25, 50, 100];

export default function AdminPage() {
  const user = useAuthGuard(["supervisor", "admin"]);
  const [tab, setTab] = useState<Tab>("barbers");
  const [barbers, setBarbers] = useState<User[]>([]);
  const [users, setUsers] = useState<User[]>([]);
  const [employees, setEmployees] = useState<Employee[]>([]);
  const [options, setOptions] = useState<Options>({ service_types: [], departments: [], companies: [], job_titles: [] });
  const [search, setSearch] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [edit, setEdit] = useState<EditTarget>(null);
  const [employeePage, setEmployeePage] = useState(1);
  const [employeeSize, setEmployeeSize] = useState(25);

  const [smsSettings, setSmsSettings] = useState<SmsSettings | null>(null);
  const [smsForm, setSmsForm] = useState({ api_key: "" });
  const [smsMessages, setSmsMessages] = useState<SmsMessage[]>([]);
  const [smsFilter, setSmsFilter] = useState("all");
  const [accounts, setAccounts] = useState<AccountsResponse | null>(null);
  const [accountMonth, setAccountMonth] = useState(CURRENT_MONTH);
  const [accountSearch, setAccountSearch] = useState("");
  const [deviceSending, setDeviceSending] = useState(false);
  const [paymentTarget, setPaymentTarget] = useState<AccountRow | null>(null);
  const [paymentForm, setPaymentForm] = useState({ amount: "", note: "", notify_sms: false });
  const [payments, setPayments] = useState<EmployeePayment[]>([]);

  const [barberForm, setBarberForm] = useState({ username: "", full_name: "", password: "", barber_code: "" });
  const [employeeForm, setEmployeeForm] = useState({
    employee_code: "", name: "", department_name: "", company_name: "", job_title: "", phone: "",
  });
  const [userForm, setUserForm] = useState({ username: "", full_name: "", password: "", role: "supervisor" });

  const load = async () => {
    setError("");
    try {
      const [bs, us, es, os] = await Promise.allSettled([
        getAdminBarbers(), getAdminUsers(), getAdminEmployees(search || undefined), getAdminOptions(),
      ]);
      if (bs.status === "fulfilled") setBarbers(bs.value);
      if (us.status === "fulfilled") setUsers(us.value);
      if (es.status === "fulfilled") setEmployees(es.value);
      if (os.status === "fulfilled") setOptions(os.value);
    } catch (err) {
      setError(err instanceof Error ? err.message : "طھط¹ط°ظ‘ط± طھط­ظ…ظٹظ„ ط§ظ„ط¨ظٹط§ظ†ط§طھ.");
    }
  };

  useEffect(() => { if (user) void load(); }, [user?.id, search]);

  useEffect(() => {
    if (!user) return;
    if (tab === "sms") {
      void getSmsSettings().then(setSmsSettings).catch(() => {});
      void getSmsMessages(smsFilter).then(setSmsMessages).catch(() => {});
    }
  }, [tab, user?.id, smsFilter]);

  useEffect(() => {
    if (!user || tab !== "accounts") return;
    void getAccounts(accountMonth, accountSearch || undefined).then(setAccounts).catch(() => {});
  }, [tab, user?.id, accountMonth, accountSearch]);

  const openPayment = async (row: AccountRow) => {
    setPaymentTarget(row);
    setPaymentForm({ amount: "", note: "", notify_sms: false });
    try {
      const data = await getEmployeePayments(row.employee_id, accountMonth);
      setPayments(data.items);
    } catch {
      setPayments([]);
    }
  };

  const savePayment = async () => {
    if (!paymentTarget) return;
    const amount = Number(paymentForm.amount);
    if (!Number.isFinite(amount) || amount <= 0) { setError("ط£ط¯ط®ظ„ ظ…ط¨ظ„ط؛ط§ظ‹ طµط­ظٹط­ط§ظ‹ ظ„ظ„ط³ط¯ط§ط¯."); return; }
    await run(async () => {
      await addEmployeePayment(paymentTarget.employee_id, {
        amount, note: paymentForm.note || undefined, month: accountMonth,
        notify_sms: paymentForm.notify_sms,
      });
      const data = await getEmployeePayments(paymentTarget.employee_id, accountMonth);
      setPayments(data.items);
      setPaymentTarget(null);
      const refreshed = await getAccounts(accountMonth, accountSearch || undefined);
      setAccounts(refreshed);
    }, "طھظ… طھط³ط¬ظٹظ„ ط§ظ„ط³ط¯ط§ط¯ ظˆطھط­ط¯ظٹط« ط§ظ„ط­ط³ط§ط¨.");
  };

  const sendFromDevice = async () => {
    setDeviceSending(true);
    setError("");
    try {
      const pending = await getSmsMessages("pending");
      let ok = 0;
      let fail = 0;
      for (const message of pending) {
        if (!message.phone) continue;
        if (await nativeSendSms(message.phone, message.body)) {
          await markSmsSent(message.id);
          ok += 1;
        } else {
          fail += 1;
        }
      }
      setSmsMessages(await getSmsMessages(smsFilter));
      setNotice(`ط£ظڈط±ط³ظ„طھ ${ok} ط±ط³ط§ظ„ط© ظ…ظ† ط´ط±ظٹط­ط© ط§ظ„ط¬ظ‡ط§ط²${fail ? `طŒ ظˆظپط´ظ„طھ ${fail}` : ""}.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "طھط¹ط°ظ‘ط± ط§ظ„ط¥ط±ط³ط§ظ„ ظ…ظ† ط§ظ„ط¬ظ‡ط§ط².");
    } finally {
      setDeviceSending(false);
    }
  };

  const saveSmsSettings = async () => {
    if (!smsSettings) return;
    await run(async () => {
      const updated = await updateSmsSettings({
        enabled: smsSettings.enabled,
        provider: smsSettings.provider,
        api_url: smsSettings.api_url,
        api_key: smsForm.api_key || undefined,
        sender: smsSettings.sender,
        approved_template: smsSettings.approved_template,
        payment_template: smsSettings.payment_template,
      });
      setSmsSettings(updated);
      setSmsForm({ api_key: "" });
    }, "طھظ… ط­ظپط¸ ط¥ط¹ط¯ط§ط¯ط§طھ SMS.");
  };

  const run = async (action: () => Promise<unknown>, success: string) => {
    setBusy(true); setError(""); setNotice("");
    try {
      await action();
      setNotice(success);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "طھط¹ط°ظ‘ط± طھظ†ظپظٹط° ط§ظ„ط¹ظ…ظ„ظٹط©.");
    } finally {
      setBusy(false);
    }
  };

  const employeePageCount = Math.max(1, Math.ceil(employees.length / employeeSize));
  const currentEmployeePage = Math.min(employeePage, employeePageCount);
  const employeeRows = useMemo(
    () => employees.slice((currentEmployeePage - 1) * employeeSize, currentEmployeePage * employeeSize),
    [employees, currentEmployeePage, employeeSize],
  );

  const saveEdit = async () => {
    if (!edit) return;
    if (edit.type === "barber") {
      const values = edit.item as User;
      await run(async () => {
        await updateBarber(values.id, {
          full_name: values.full_name,
          barber_code: values.barber_code || undefined,
          company_code: values.company_code,
          is_active: Boolean(values.is_active),
        });
        setEdit(null);
      }, "طھظ… ط­ظپط¸ ط¨ظٹط§ظ†ط§طھ ط§ظ„ط­ظ„ط§ظ‚.");
    } else if (edit.type === "employee") {
      const values = edit.item as Employee;
      await run(async () => {
        await updateEmployee(values.id, {
          employee_code: values.employee_code,
          name: values.name,
          job_title: values.job_title || null,
          department_name: values.department_name || null,
          company_name: values.company_name || null,
          phone: values.phone || null,
          is_active: values.is_active !== false,
        });
        setEdit(null);
      }, "طھظ… ط­ظپط¸ ط¨ظٹط§ظ†ط§طھ ط§ظ„ظ…ظˆط¸ظپ.");
    } else {
      const values = edit.item as User;
      await run(async () => {
        await updateAdminUser(values.id, {
          full_name: values.full_name,
          role: values.role,
          company_code: values.company_code,
          is_active: Boolean(values.is_active),
        });
        setEdit(null);
      }, "طھظ… ط­ظپط¸ ط¨ظٹط§ظ†ط§طھ ط§ظ„ظ…ط³طھط®ط¯ظ….");
    }
  };

  const openEdit = (target: EditTarget) => {
    setError("");
    setNotice("");
    setEdit(target);
  };

  const editField = (key: string, value: string | boolean) => {
    setEdit((current) => {
      if (!current) return current;
      return { ...current, item: { ...current.item, [key]: value } } as EditTarget;
    });
  };

  return (
    <AppShell user={user} title="ط¥ط¯ط§ط±ط© ط§ظ„ظ†ط¸ط§ظ…" subtitle="ط§ظ„ط­ظ„ط§ظ‚ظˆظ†طŒ ط§ظ„ظ…ظˆط¸ظپظˆظ†طŒ ظˆط§ظ„ظ…ط³طھط®ط¯ظ…ظˆظ†">
      {error && <div className="alert danger">{error}</div>}
      {notice && <div className="alert success">{notice}</div>}

      <div className="chips" style={{ marginBottom: 16 }}>
        {([["barbers", "ط§ظ„ط­ظ„ط§ظ‚ظˆظ†"], ["employees", "ط§ظ„ظ…ظˆط¸ظپظˆظ†"], ["users", "ط§ظ„ظ…ط³طھط®ط¯ظ…ظˆظ†"], ["sms", "ط±ط³ط§ط¦ظ„ SMS"], ["accounts", "ط§ظ„ط­ط³ط§ط¨ط§طھ ظˆط§ظ„ط³ط¯ط§ط¯"]] as Array<[Tab, string]>).map(([key, label]) => (
          <button key={key} className={`chip ${tab === key ? "active" : ""}`} onClick={() => setTab(key)}>{label}</button>
        ))}
        <div className="section-spacer" />
        <button className="secondary-btn btn-sm" onClick={() => void load()}><RefreshCw size={14} /> طھط­ط¯ظٹط«</button>
      </div>

      {tab === "barbers" && (
        <>
          <div className="section-head"><h3 className="section-title">ط¥ط¶ط§ظپط© ط­ظ„ط§ظ‚</h3></div>
          <div className="form-panel card" style={{ marginBottom: 18 }}>
            <div className="form-grid">
              <div className="field"><label>ط§ط³ظ… ط§ظ„ظ…ط³طھط®ط¯ظ…</label><input className="input" value={barberForm.username} onChange={(e) => setBarberForm({ ...barberForm, username: e.target.value })} /></div>
              <div className="field"><label>ط§ظ„ط§ط³ظ… ط§ظ„ظƒط§ظ…ظ„</label><input className="input" value={barberForm.full_name} onChange={(e) => setBarberForm({ ...barberForm, full_name: e.target.value })} /></div>
              <div className="field"><label>ظƒظˆط¯ ط§ظ„ط­ظ„ط§ظ‚</label><input className="input" value={barberForm.barber_code} onChange={(e) => setBarberForm({ ...barberForm, barber_code: e.target.value })} placeholder="BRB-003" /></div>
              <div className="field"><label>ظƒظ„ظ…ط© ط§ظ„ظ…ط±ظˆط±</label><input className="input" type="password" value={barberForm.password} onChange={(e) => setBarberForm({ ...barberForm, password: e.target.value })} /></div>
            </div>
            <button className="primary-btn" disabled={busy || !barberForm.username || !barberForm.password || !barberForm.barber_code}
              onClick={() => run(async () => {
                await addBarber(barberForm);
                setBarberForm({ username: "", full_name: "", password: "", barber_code: "" });
              }, "طھظ…طھ ط¥ط¶ط§ظپط© ط§ظ„ط­ظ„ط§ظ‚ â€” ظٹط¬ط¨ طھط؛ظٹظٹط± ظƒظ„ظ…ط© ط§ظ„ظ…ط±ظˆط± ط¹ظ†ط¯ ط£ظˆظ„ ط¯ط®ظˆظ„.")}><UserPlus size={15} /> ط¥ط¶ط§ظپط©</button>
          </div>

          <div className="table-card">
            <div className="table-scroll">
              <table className="table">
                <thead><tr><th>ط§ظ„ط§ط³ظ…</th><th>ط§ط³ظ… ط§ظ„ظ…ط³طھط®ط¯ظ…</th><th>ط§ظ„ظƒظˆط¯</th><th>ط§ظ„ط­ط§ظ„ط©</th><th>2FA</th><th>ط¥ط¬ط±ط§ط،ط§طھ</th></tr></thead>
                <tbody>
                  {barbers.length === 0 && <tr><td colSpan={6}><div className="empty">ظ„ط§ ظٹظˆط¬ط¯ ط­ظ„ط§ظ‚ظˆظ†</div></td></tr>}
                  {barbers.map((b) => (
                    <tr key={b.id}>
                      <td><strong>{b.full_name}</strong></td><td>{b.username}</td><td>{b.barber_code || "â€”"}</td>
                      <td><span className={`status ${b.is_active ? "status-approved" : "status-rejected"}`}>{b.is_active ? "ظ†ط´ط·" : "ظ…ط¹ط·ظ‘ظ„"}</span></td>
                      <td>{b.totp_enabled ? "ظ…ظپط¹ظ‘ظ„" : "â€”"}</td>
                      <td>
                        <div className="table-actions">
                          <button className="secondary-btn btn-sm" onClick={() => openEdit({ type: "barber", item: b })}><Pencil size={13} /> طھط¹ط¯ظٹظ„</button>
                          <button className="ghost-btn btn-sm" onClick={() => void run(() => updateBarber(b.id, { is_active: !b.is_active }), "طھظ… طھط­ط¯ظٹط« ط§ظ„ط­ط§ظ„ط©.")}>{b.is_active ? "طھط¹ط·ظٹظ„" : "طھظپط¹ظٹظ„"}</button>
                          <button className="danger-btn btn-sm" onClick={() => void run(() => deleteBarber(b.id), "طھظ… ط­ط°ظپ ط§ظ„ط­ظ„ط§ظ‚.")}><Trash2 size={13} /></button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}

      {tab === "employees" && (
        <>
          <div className="section-head"><h3 className="section-title">ط¥ط¶ط§ظپط© ظ…ظˆط¸ظپ</h3></div>
          <div className="form-panel card" style={{ marginBottom: 18 }}>
            <div className="form-grid">
              <div className="field"><label>ظƒظˆط¯ ط§ظ„ظ…ظˆط¸ظپ *</label><input className="input" value={employeeForm.employee_code} onChange={(e) => setEmployeeForm({ ...employeeForm, employee_code: e.target.value })} /></div>
              <div className="field"><label>ط§ظ„ط§ط³ظ… *</label><input className="input" value={employeeForm.name} onChange={(e) => setEmployeeForm({ ...employeeForm, name: e.target.value })} /></div>
              <div className="field"><label>ط±ظ‚ظ… ط§ظ„ظ‡ط§طھظپ</label><input className="input" dir="ltr" value={employeeForm.phone} onChange={(e) => setEmployeeForm({ ...employeeForm, phone: e.target.value })} placeholder="05xxxxxxxx" /></div>
              <div className="field"><label>ط§ظ„ط¥ط¯ط§ط±ط©</label><input className="input" value={employeeForm.department_name} onChange={(e) => setEmployeeForm({ ...employeeForm, department_name: e.target.value })} list="admin-departments" />
                <datalist id="admin-departments">{options.departments.map((d) => <option key={d} value={d} />)}</datalist>
              </div>
              <div className="field"><label>ط§ظ„ط´ط±ظƒط©</label><input className="input" value={employeeForm.company_name} onChange={(e) => setEmployeeForm({ ...employeeForm, company_name: e.target.value })} list="admin-companies" />
                <datalist id="admin-companies">{options.companies.map((d) => <option key={d} value={d} />)}</datalist>
              </div>
              <div className="field"><label>ط§ظ„ظˆط¸ظٹظپط©</label><input className="input" value={employeeForm.job_title} onChange={(e) => setEmployeeForm({ ...employeeForm, job_title: e.target.value })} list="admin-jobs" />
                <datalist id="admin-jobs">{options.job_titles.map((d) => <option key={d} value={d} />)}</datalist>
              </div>
            </div>
            <button className="primary-btn" disabled={busy || !employeeForm.employee_code || !employeeForm.name}
              onClick={() => run(async () => {
                await addEmployee(employeeForm);
                setEmployeeForm({ employee_code: "", name: "", department_name: "", company_name: "", job_title: "", phone: "" });
              }, "طھظ…طھ ط¥ط¶ط§ظپط© ط§ظ„ظ…ظˆط¸ظپ.")}><UserPlus size={15} /> ط¥ط¶ط§ظپط© ظ…ظˆط¸ظپ</button>
          </div>

          <div className="card" style={{ marginBottom: 16 }}>
            <div className="section-head"><h3 className="section-title">ط§ط³طھظٹط±ط§ط¯ ط§ظ„ظ…ظˆط¸ظپظٹظ†</h3></div>
            <p style={{ color: "var(--muted)", fontSize: 13, marginTop: 0 }}>
              ظ…ظ„ظپ CSV ط£ظˆ Excel ط¨ط§ظ„ط£ط¹ظ…ط¯ط©: employee_code, name, job_title, department_name, company_name, phone
            </p>
            <input type="file" accept=".csv,.xlsx,.xlsm" className="input"
              onChange={async (e) => {
                const file = e.target.files?.[0];
                if (!file) return;
                await run(async () => {
                  const result = await importEmployees(file);
                  setNotice(`طھظ… ط§ظ„ط§ط³طھظٹط±ط§ط¯: ${result.created} ط¬ط¯ظٹط¯طŒ ${result.updated} ظ…ط­ط¯ظ‘ط«طŒ ${result.skipped.length} ظ…ط±ظپظˆط¶.`);
                }, "طھظ… ط§ظ„ط§ط³طھظٹط±ط§ط¯.");
                e.target.value = "";
              }} />
          </div>

          <div className="filters">
            <input className="input" placeholder="ط¨ط­ط« ط¨ط§ظ„ظƒظˆط¯ ط£ظˆ ط§ظ„ط§ط³ظ… ط£ظˆ ط§ظ„ظ‡ط§طھظپ" value={search} onChange={(e) => { setSearch(e.target.value); setEmployeePage(1); }} />
            <span style={{ color: "var(--muted)", fontSize: 12 }}>{employees.length} ظ…ظˆط¸ظپ</span>
          </div>
          <div className="table-card">
            <div className="table-scroll">
              <table className="table">
                <thead><tr><th>ط§ظ„ظƒظˆط¯</th><th>ط§ظ„ط§ط³ظ…</th><th>ط±ظ‚ظ… ط§ظ„ظ‡ط§طھظپ</th><th>ط§ظ„ط¥ط¯ط§ط±ط©</th><th>ط§ظ„ط´ط±ظƒط©</th><th>ط§ظ„ظˆط¸ظٹظپط©</th><th>ط¥ط¬ط±ط§ط،ط§طھ</th></tr></thead>
                <tbody>
                  {employeeRows.length === 0 && <tr><td colSpan={7}><div className="empty"><Users size={28} /><div>ظ„ط§ ظٹظˆط¬ط¯ ظ…ظˆط¸ظپظˆظ†</div></div></td></tr>}
                  {employeeRows.map((e) => (
                    <tr key={e.id}>
                      <td><strong>{e.employee_code}</strong></td>
                      <td>{e.name}</td>
                      <td dir="ltr" style={{ textAlign: "right" }}>{e.phone || "â€”"}</td>
                      <td>{e.department_name || "â€”"}</td>
                      <td>{e.company_name || "â€”"}</td>
                      <td>{e.job_title || "â€”"}</td>
                      <td>
                        <div className="table-actions">
                          <button className="secondary-btn btn-sm" onClick={() => openEdit({ type: "employee", item: e })}><Pencil size={13} /> طھط¹ط¯ظٹظ„</button>
                          <button className="danger-btn btn-sm" onClick={() => void run(() => deleteEmployee(e.id), "طھظ… ط­ط°ظپ ط§ظ„ظ…ظˆط¸ظپ.")}><Trash2 size={13} /></button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="table-pager">
              <span>طµظپط­ط© {currentEmployeePage} ظ…ظ† {employeePageCount} آ· {employees.length} ظ…ظˆط¸ظپ</span>
              <div className="spacer" />
              <select className="select" style={{ width: 80 }} value={employeeSize} onChange={(e) => { setEmployeeSize(Number(e.target.value)); setEmployeePage(1); }}>
                {PAGE_SIZES.map((n) => <option key={n} value={n}>{n}</option>)}
              </select>
              <button className="ghost-btn btn-sm" disabled={currentEmployeePage <= 1} onClick={() => setEmployeePage(currentEmployeePage - 1)}>ط§ظ„ط³ط§ط¨ظ‚</button>
              <button className="ghost-btn btn-sm" disabled={currentEmployeePage >= employeePageCount} onClick={() => setEmployeePage(currentEmployeePage + 1)}>ط§ظ„طھط§ظ„ظٹ</button>
            </div>
          </div>
        </>
      )}

      {tab === "users" && (
        <>
          <div className="section-head"><h3 className="section-title">ط¥ط¶ط§ظپط© ظ…ط³طھط®ط¯ظ… ط¥ط¯ط§ط±ظٹ</h3></div>
          <div className="form-panel card" style={{ marginBottom: 18 }}>
            <div className="form-grid">
              <div className="field"><label>ط§ط³ظ… ط§ظ„ظ…ط³طھط®ط¯ظ…</label><input className="input" value={userForm.username} onChange={(e) => setUserForm({ ...userForm, username: e.target.value })} /></div>
              <div className="field"><label>ط§ظ„ط§ط³ظ… ط§ظ„ظƒط§ظ…ظ„</label><input className="input" value={userForm.full_name} onChange={(e) => setUserForm({ ...userForm, full_name: e.target.value })} /></div>
              <div className="field"><label>ط§ظ„ط¯ظˆط±</label>
                <select className="select" value={userForm.role} onChange={(e) => setUserForm({ ...userForm, role: e.target.value })}>
                  <option value="supervisor">ظ…ط¯ظٹط± ط§ظ„طµط§ظ„ظˆظ†</option><option value="admin">ظ…ط¯ظٹط± ط§ظ„ظ†ط¸ط§ظ…</option><option value="viewer">ظ…ط³طھط¹ط±ط¶</option>
                </select>
              </div>
              <div className="field"><label>ظƒظ„ظ…ط© ط§ظ„ظ…ط±ظˆط±</label><input className="input" type="password" value={userForm.password} onChange={(e) => setUserForm({ ...userForm, password: e.target.value })} /></div>
            </div>
            <button className="primary-btn" disabled={busy || !userForm.username || !userForm.password}
              onClick={() => run(async () => {
                await addAdminUser(userForm);
                setUserForm({ username: "", full_name: "", password: "", role: "supervisor" });
              }, "طھظ…طھ ط¥ط¶ط§ظپط© ط§ظ„ظ…ط³طھط®ط¯ظ….")}><UserPlus size={15} /> ط¥ط¶ط§ظپط©</button>
          </div>

          <div className="table-card">
            <div className="table-scroll">
              <table className="table">
                <thead><tr><th>ط§ظ„ط§ط³ظ…</th><th>ط§ط³ظ… ط§ظ„ظ…ط³طھط®ط¯ظ…</th><th>ط§ظ„ط¯ظˆط±</th><th>ط§ظ„ط­ط§ظ„ط©</th><th>ط¥ط¬ط±ط§ط،ط§طھ</th></tr></thead>
                <tbody>
                  {users.length === 0 && <tr><td colSpan={5}><div className="empty">ظ„ط§ ظٹظˆط¬ط¯ ظ…ط³طھط®ط¯ظ…ظˆظ†</div></td></tr>}
                  {users.map((u) => (
                    <tr key={u.id}>
                      <td><strong>{u.full_name}</strong></td><td>{u.username}</td><td>{u.role}</td>
                      <td><span className={`status ${u.is_active ? "status-approved" : "status-rejected"}`}>{u.is_active ? "ظ†ط´ط·" : "ظ…ط¹ط·ظ‘ظ„"}</span></td>
                      <td>
                        <div className="table-actions">
                          <button className="secondary-btn btn-sm" onClick={() => openEdit({ type: "user", item: u })}><Pencil size={13} /> طھط¹ط¯ظٹظ„</button>
                          <button className="ghost-btn btn-sm" onClick={() => void run(() => updateAdminUser(u.id, { is_active: !u.is_active }), "طھظ… طھط­ط¯ظٹط« ط§ظ„ط­ط§ظ„ط©.")}>{u.is_active ? "طھط¹ط·ظٹظ„" : "طھظپط¹ظٹظ„"}</button>
                          <button className="ghost-btn btn-sm" onClick={() => void run(() => reset2fa(u.id), "طھظ…طھ ط¥ط¹ط§ط¯ط© ط¶ط¨ط· 2FA.")}>ط¥ط¹ط§ط¯ط© 2FA</button>
                          <button className="danger-btn btn-sm" onClick={() => void run(() => deleteAdminUser(u.id), "طھظ… ط­ط°ظپ ط§ظ„ظ…ط³طھط®ط¯ظ….")}><Trash2 size={13} /></button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}

      {tab === "sms" && (
        <>
          <div className="section-head"><h3 className="section-title">ط¥ط¹ط¯ط§ط¯ط§طھ ط¨ظˆط§ط¨ط© ط§ظ„ط±ط³ط§ط¦ظ„ ط§ظ„ظ†طµظٹط©</h3></div>
          {!smsSettings ? (
            <div className="skeleton" style={{ height: 200 }} />
          ) : (
            <div className="form-panel card" style={{ marginBottom: 18 }}>
              <div className="form-grid">
                <div className="field">
                  <label>ط­ط§ظ„ط© ط§ظ„ط¥ط±ط³ط§ظ„</label>
                  <select className="select" value={smsSettings.enabled ? "1" : "0"} onChange={(e) => setSmsSettings({ ...smsSettings, enabled: e.target.value === "1" })}>
                    <option value="1">ظ…ظپط¹ظ‘ظ„</option><option value="0">ظ…ط¹ط·ظ‘ظ„ (طھط³ط¬ظٹظ„ ظپظ‚ط·)</option>
                  </select>
                </div>
                <div className="field">
                  <label>ظ…ط²ظˆظ‘ط¯ ط§ظ„ط®ط¯ظ…ط©</label>
                  <select className="select" value={smsSettings.provider} onChange={(e) => setSmsSettings({ ...smsSettings, provider: e.target.value })}>
                    <option value="generic_http">HTTP ط¹ط§ظ… (ط¨ظˆط§ط¨ط© ظ…ط­ظ„ظٹط©)</option>
                    <option value="twilio">Twilio</option>
                    <option value="device_sms">SMS ظ…ظ† ط´ط±ظٹط­ط© ط§ظ„ظ‡ط§طھظپ (ط§ظ„طھط·ط¨ظٹظ‚)</option>
                    <option value="log">طھط³ط¬ظٹظ„ ظپظ‚ط·</option>
                  </select>
                </div>
                <div className="field">
                  <label>ط¹ظ†ظˆط§ظ† ط§ظ„ط¨ظˆط§ط¨ط© (API URL)</label>
                  <input className="input" dir="ltr" value={smsSettings.api_url} onChange={(e) => setSmsSettings({ ...smsSettings, api_url: e.target.value })} placeholder="https://sms-provider.example/api/send" />
                </div>
                <div className="field">
                  <label>ظ…ظپطھط§ط­ API</label>
                  <input className="input" dir="ltr" type="password" value={smsForm.api_key} onChange={(e) => setSmsForm({ ...smsForm, api_key: e.target.value })} placeholder={smsSettings.api_key_set ? "ظ…ط­ظپظˆط¸ ظ…ط³ط¨ظ‚ط§ظ‹ â€” ط§طھط±ظƒظ‡ ظپط§ط±ط؛ط§ظ‹ ظ„ظ„ط¥ط¨ظ‚ط§ط،" : "ط£ط¯ط®ظ„ ط§ظ„ظ…ظپطھط§ط­"} />
                </div>
                <div className="field">
                  <label>ط§ط³ظ… ط§ظ„ظ…ط±ط³ظ„</label>
                  <input className="input" value={smsSettings.sender} onChange={(e) => setSmsSettings({ ...smsSettings, sender: e.target.value })} />
                </div>
                <div className="field full">
                  <label>ظ‚ط§ظ„ط¨ ط±ط³ط§ظ„ط© ط§ظ„ط§ط¹طھظ…ط§ط¯</label>
                  <textarea className="textarea" value={smsSettings.approved_template} onChange={(e) => setSmsSettings({ ...smsSettings, approved_template: e.target.value })} />
                  <span className="hint">ط§ظ„ظ…طھط؛ظٹط±ط§طھ: {"{name} {amount} {total} {code}"} â€” total ظ‡ظˆ ط¥ط¬ظ…ط§ظ„ظٹ ط§ظ„ط´ظ‡ط±.</span>
                </div>
                <div className="field full">
                  <label>ظ‚ط§ظ„ط¨ ط±ط³ط§ظ„ط© ط§ظ„ط³ط¯ط§ط¯</label>
                  <textarea className="textarea" value={smsSettings.payment_template} onChange={(e) => setSmsSettings({ ...smsSettings, payment_template: e.target.value })} />
                  <span className="hint">ط§ظ„ظ…طھط؛ظٹط±ط§طھ: {"{name} {amount} {balance} {total} {code}"}</span>
                </div>
              </div>
              <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
                <button className="primary-btn" disabled={busy || user?.role !== "admin"} onClick={() => void saveSmsSettings()}>ط­ظپط¸ ط§ظ„ط¥ط¹ط¯ط§ط¯ط§طھ</button>
                {user?.role !== "admin" && <span style={{ color: "var(--muted)", fontSize: 12 }}>ط§ظ„طھط¹ط¯ظٹظ„ ظ…طھط§ط­ ظ„ظ…ط¯ظٹط± ط§ظ„ظ†ط¸ط§ظ… ظپظ‚ط·.</span>}
                {smsSettings.provider === "device_sms" && (
                  <button className="secondary-btn" disabled={deviceSending} onClick={() => void sendFromDevice()}>
                    ط¥ط±ط³ط§ظ„ ط§ظ„ظ…ط¹ظ„ظ‘ظ‚ ظ…ظ† ط´ط±ظٹط­ط© ظ‡ط°ط§ ط§ظ„ط¬ظ‡ط§ط²
                  </button>
                )}
              </div>
              <p style={{ color: "var(--muted)", fontSize: 12, margin: 0 }}>
                ط§ظ„ط¥ط¹ط¯ط§ط¯ط§طھ طھظڈط¯ط®ظ„ ظ‡ظ†ط§ ظٹط¯ظˆظٹط§ظ‹ ظ…ظ† ط¨ظٹط§ظ†ط§طھ ظ…ط²ظˆظ‘ط¯ ط®ط¯ظ…ط© ط§ظ„ط±ط³ط§ط¦ظ„ (ط¨ظˆط§ط¨ط© SMS). ظ„ط§ ظٹظˆط¬ط¯ ط±ط¨ط· طھظ„ظ‚ط§ط¦ظٹ ظ„ظ„ظ‡ط§طھظپ.
                ط§ط®طھط± آ«SMS ظ…ظ† ط´ط±ظٹط­ط© ط§ظ„ظ‡ط§طھظپآ» ظپظ‚ط· ط¹ظ†ط¯ ط§ط³طھط®ط¯ط§ظ… طھط·ط¨ظٹظ‚ ط§ظ„ط¬ظˆط§ظ„ ط¹ظ„ظ‰ ط¬ظ‡ط§ط² ط¨ظ‡ ط´ط±ظٹط­ط©طŒ ط«ظ… ط§ط¶ط؛ط· آ«ط¥ط±ط³ط§ظ„ ط§ظ„ظ…ط¹ظ„ظ‘ظ‚ ظ…ظ† ط´ط±ظٹط­ط© ظ‡ط°ط§ ط§ظ„ط¬ظ‡ط§ط²آ».
              </p>
            </div>
          )}

          <div className="section-head">
            <h3 className="section-title">ط³ط¬ظ„ ط§ظ„ط±ط³ط§ط¦ظ„</h3>
            <div className="section-spacer" />
            <select className="select" style={{ width: 160 }} value={smsFilter} onChange={(e) => setSmsFilter(e.target.value)}>
              <option value="all">ط§ظ„ظƒظ„</option><option value="sent">ط£ظڈط±ط³ظ„طھ</option>
              <option value="pending">ط¨ط§ظ†طھط¸ط§ط±</option><option value="failed">ظپط´ظ„طھ</option>
              <option value="no_phone">ط¨ظ„ط§ ط±ظ‚ظ… ظ‡ط§طھظپ</option>
            </select>
          </div>
          <div className="table-card">
            <div className="table-scroll">
              <table className="table">
                <thead><tr><th>ط§ظ„ظ…ظˆط¸ظپ</th><th>ط§ظ„ظ‡ط§طھظپ</th><th>ط§ظ„ظ†طµ</th><th>ط§ظ„ط­ط§ظ„ط©</th><th>ط§ظ„طھط§ط±ظٹط®</th><th>ط¥ط¬ط±ط§ط،</th></tr></thead>
                <tbody>
                  {smsMessages.length === 0 && <tr><td colSpan={6}><div className="empty">ظ„ط§ طھظˆط¬ط¯ ط±ط³ط§ط¦ظ„</div></td></tr>}
                  {smsMessages.map((m) => (
                    <tr key={m.id}>
                      <td>{m.employee_name || m.employee_code}<small><br />{m.employee_code}</small></td>
                      <td dir="ltr">{m.phone || "â€”"}</td>
                      <td style={{ whiteSpace: "normal", minWidth: 260 }}>{m.body}</td>
                      <td>
                        <span className={`status ${m.status === "sent" ? "status-approved" : m.status === "failed" || m.status === "no_phone" ? "status-rejected" : "status-pending"}`}>
                          {SMS_STATUS_LABEL[m.status] || m.status}
                        </span>
                        {m.error && <small style={{ display: "block", color: "var(--danger)" }}>{m.error}</small>}
                      </td>
                      <td>{new Date(m.created_at).toLocaleString("ar-EG-u-nu-latn", { dateStyle: "short", timeStyle: "short" })}</td>
                      <td>
                        {m.status !== "sent" && m.phone && (
                          <button className="secondary-btn btn-sm" disabled={busy} onClick={() => void run(async () => {
                            await resendSms(m.id);
                            setSmsMessages(await getSmsMessages(smsFilter));
                          }, "طھظ…طھ ط¥ط¹ط§ط¯ط© ط§ظ„ط¥ط±ط³ط§ظ„.")}>ط¥ط¹ط§ط¯ط© ط¥ط±ط³ط§ظ„</button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}

      {tab === "accounts" && (
        <>
          <div className="stats-grid">
            <div className="metric primary"><div className="metric-label">ط¥ط¬ظ…ط§ظ„ظٹ ط§ظ„ظ…ط³طھط­ظ‚</div><div className="metric-value">{accounts?.totals.charged.toFixed(2) || "0.00"}</div><div className="metric-foot">ط´ظ‡ط± {accountMonth}</div></div>
            <div className="metric good"><div className="metric-label">ط§ظ„ظ…ط³ط¯ظژظ‘ط¯</div><div className="metric-value">{accounts?.totals.paid.toFixed(2) || "0.00"}</div></div>
            <div className="metric warn"><div className="metric-label">ط§ظ„ظ…طھط¨ظ‚ظٹ</div><div className="metric-value">{accounts?.totals.balance.toFixed(2) || "0.00"}</div></div>
            <div className="metric"><div className="metric-label">ط§ظ„ظ…ظˆط¸ظپظˆظ†</div><div className="metric-value">{accounts?.totals.employees || 0}</div></div>
          </div>

          <div className="filters">
            <input className="input" type="month" value={accountMonth} onChange={(e) => setAccountMonth(e.target.value || CURRENT_MONTH)} />
            <input className="input" placeholder="ط¨ط­ط« ط¨ط§ظ„ظƒظˆط¯ ط£ظˆ ط§ظ„ط§ط³ظ…" value={accountSearch} onChange={(e) => setAccountSearch(e.target.value)} />
          </div>

          <div className="table-card">
            <div className="table-scroll">
              <table className="table">
                <thead><tr><th>ط§ظ„ظƒظˆط¯</th><th>ط§ظ„ط§ط³ظ…</th><th>ط§ظ„ط´ط±ظƒط©</th><th>ط§ظ„ظ‡ط§طھظپ</th><th>ط§ظ„ظ…ط³طھط­ظ‚</th><th>ط§ظ„ظ…ط³ط¯ظژظ‘ط¯</th><th>ط§ظ„ظ…طھط¨ظ‚ظٹ</th><th>ط¥ط¬ط±ط§ط،</th></tr></thead>
                <tbody>
                  {(accounts?.items || []).filter((r) => r.charged > 0 || r.paid > 0).slice(0, 300).map((row) => (
                    <tr key={row.employee_id} className={row.balance > 0 ? "row-pending" : ""}>
                      <td><strong>{row.employee_code}</strong></td>
                      <td>{row.name}</td>
                      <td>{row.company_name || "â€”"}</td>
                      <td dir="ltr">{row.phone || "â€”"}</td>
                      <td>{row.charged.toFixed(2)}</td>
                      <td>{row.paid.toFixed(2)}</td>
                      <td><strong>{row.balance.toFixed(2)}</strong></td>
                      <td><button className="secondary-btn btn-sm" onClick={() => void openPayment(row)}>طھط³ط¯ظٹط¯</button></td>
                    </tr>
                  ))}
                  {(accounts?.items || []).every((r) => r.charged === 0 && r.paid === 0) && (
                    <tr><td colSpan={8}><div className="empty">ظ„ط§ طھظˆط¬ط¯ ط­ط³ط§ط¨ط§طھ ظپظٹ ظ‡ط°ط§ ط§ظ„ط´ظ‡ط±</div></td></tr>
                  )}
                </tbody>
              </table>
            </div>
            <div className="table-pager"><span>طھط¸ظ‡ط± ط£ظˆظ„ 300 ط­ط³ط§ط¨ ط¨ط§ظ„طھط±طھظٹط¨ ط­ط³ط¨ ط§ظ„ظ…طھط¨ظ‚ظٹ</span></div>
          </div>

          {paymentTarget && (
            <div className="modal-backdrop" onClick={() => setPaymentTarget(null)}>
              <div className="modal" onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true">
                <div className="modal-head">
                  <h3>ط³ط¯ط§ط¯ ظ„ط­ط³ط§ط¨ {paymentTarget.name}</h3>
                  <div className="section-spacer" />
                  <button className="icon-btn" onClick={() => setPaymentTarget(null)} aria-label="ط¥ط؛ظ„ط§ظ‚"><X size={16} /></button>
                </div>
                <div className="modal-body">
                  <div className="detail-grid" style={{ marginBottom: 14 }}>
                    <div className="detail-item"><div className="k">ط§ظ„ظ…ط³طھط­ظ‚</div><div className="v">{paymentTarget.charged.toFixed(2)}</div></div>
                    <div className="detail-item"><div className="k">ط§ظ„ظ…ط³ط¯ظژظ‘ط¯</div><div className="v">{paymentTarget.paid.toFixed(2)}</div></div>
                    <div className="detail-item"><div className="k">ط§ظ„ظ…طھط¨ظ‚ظٹ</div><div className="v">{paymentTarget.balance.toFixed(2)}</div></div>
                    <div className="detail-item"><div className="k">ط§ظ„ط´ظ‡ط±</div><div className="v">{accountMonth}</div></div>
                  </div>
                  <div className="form-grid">
                    <div className="field"><label>ط§ظ„ظ…ط¨ظ„ط؛ ط§ظ„ظ…ط³ط¯ظژظ‘ط¯</label><input className="input" type="number" min="0" step="0.01" value={paymentForm.amount} onChange={(e) => setPaymentForm({ ...paymentForm, amount: e.target.value })} /></div>
                    <div className="field"><label>ظ…ظ„ط§ط­ط¸ط©</label><input className="input" value={paymentForm.note} onChange={(e) => setPaymentForm({ ...paymentForm, note: e.target.value })} placeholder="ظ†ظ‚ط¯ط§ظ‹ / طھط­ظˆظٹظ„..." /></div>
                    <div className="field full" style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
                      <input id="pay-sms" type="checkbox" checked={paymentForm.notify_sms} onChange={(e) => setPaymentForm({ ...paymentForm, notify_sms: e.target.checked })} />
                      <label htmlFor="pay-sms">ط¥ط±ط³ط§ظ„ ط±ط³ط§ظ„ط© SMS ظ„ظ„ظ…ظˆط¸ظپ ط¨ط¥ظٹطµط§ظ„ ط§ظ„ط³ط¯ط§ط¯</label>
                    </div>
                  </div>
                  {payments.length > 0 && (
                    <div style={{ marginTop: 16 }}>
                      <div className="section-title" style={{ fontSize: 14, marginBottom: 6 }}>ط³ط¯ط§ط¯ ط³ط§ط¨ظ‚ ظ„ظ‡ط°ط§ ط§ظ„ط´ظ‡ط±</div>
                      {payments.map((p) => (
                        <div key={p.id} className="rank-row">
                          <div className="rank-name" style={{ width: "auto", flex: 1 }}>{p.note || "ط³ط¯ط§ط¯"}</div>
                          <div>{p.amount.toFixed(2)}</div>
                          <div className="rank-value">{new Date(p.paid_at).toLocaleDateString("ar-EG-u-nu-latn")}</div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
                <div className="modal-actions">
                  <button className="primary-btn" disabled={busy} onClick={() => void savePayment()}>ط­ظپط¸ ط§ظ„ط³ط¯ط§ط¯</button>
                  <button className="ghost-btn" onClick={() => setPaymentTarget(null)}>ط¥ظ„ط؛ط§ط،</button>
                </div>
              </div>
            </div>
          )}
        </>
      )}

      {edit && (
        <div className="modal-backdrop" onClick={() => !busy && setEdit(null)}>
          <div className="modal" onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true">
            <div className="modal-head">
              <h3>طھط¹ط¯ظٹظ„ {edit.type === "barber" ? "ط§ظ„ط­ظ„ط§ظ‚" : edit.type === "employee" ? "ط§ظ„ظ…ظˆط¸ظپ" : "ط§ظ„ظ…ط³طھط®ط¯ظ…"}</h3>
              <div className="section-spacer" />
              <button className="icon-btn" onClick={() => setEdit(null)} aria-label="ط¥ط؛ظ„ط§ظ‚"><X size={16} /></button>
            </div>
            <div className="modal-body">
              {error && <div className="alert danger">{error}</div>}
              <div className="form-grid">
                <div className="field">
                  <label>ط§ظ„ط§ط³ظ…</label>
                  {edit.type === "employee" ? (
                    <input className="input" value={(edit.item as Employee).name || ""} onChange={(e) => editField("name", e.target.value)} />
                  ) : (
                    <input className="input" value={(edit.item as User).full_name || ""} onChange={(e) => editField("full_name", e.target.value)} />
                  )}
                </div>
                {edit.type === "employee" && (
                  <>
                    <div className="field"><label>ظƒظˆط¯ ط§ظ„ظ…ظˆط¸ظپ</label><input className="input" value={(edit.item as Employee).employee_code || ""} onChange={(e) => editField("employee_code", e.target.value)} /></div>
                    <div className="field"><label>ط±ظ‚ظ… ط§ظ„ظ‡ط§طھظپ</label><input className="input" dir="ltr" value={(edit.item as Employee).phone || ""} onChange={(e) => editField("phone", e.target.value)} /></div>
                    <div className="field"><label>ط§ظ„ط¥ط¯ط§ط±ط©</label><input className="input" value={(edit.item as Employee).department_name || ""} onChange={(e) => editField("department_name", e.target.value)} list="edit-departments" />
                      <datalist id="edit-departments">{options.departments.map((d) => <option key={d} value={d} />)}</datalist>
                    </div>
                    <div className="field"><label>ط§ظ„ط´ط±ظƒط©</label><input className="input" value={(edit.item as Employee).company_name || ""} onChange={(e) => editField("company_name", e.target.value)} list="edit-companies" />
                      <datalist id="edit-companies">{options.companies.map((d) => <option key={d} value={d} />)}</datalist>
                    </div>
                    <div className="field"><label>ط§ظ„ظˆط¸ظٹظپط©</label><input className="input" value={(edit.item as Employee).job_title || ""} onChange={(e) => editField("job_title", e.target.value)} /></div>
                  </>
                )}
                {edit.type === "barber" && (
                  <div className="field"><label>ظƒظˆط¯ ط§ظ„ط­ظ„ط§ظ‚</label><input className="input" value={edit.item.barber_code || ""} onChange={(e) => editField("barber_code", e.target.value)} /></div>
                )}
                {edit.type === "user" && (
                  <div className="field"><label>ط§ظ„ط¯ظˆط±</label>
                    <select className="select" value={edit.item.role} onChange={(e) => editField("role", e.target.value)}>
                      <option value="supervisor">ظ…ط¯ظٹط± ط§ظ„طµط§ظ„ظˆظ†</option><option value="admin">ظ…ط¯ظٹط± ط§ظ„ظ†ط¸ط§ظ…</option><option value="viewer">ظ…ط³طھط¹ط±ط¶</option>
                    </select>
                  </div>
                )}
                <div className="field">
                  <label>ط§ظ„ط­ط§ظ„ط©</label>
                  <select className="select" value={edit.item.is_active === false ? "0" : "1"} onChange={(e) => editField("is_active", e.target.value === "1")}>
                    <option value="1">ظ†ط´ط·</option><option value="0">ظ…ط¹ط·ظ‘ظ„</option>
                  </select>
                </div>
              </div>
            </div>
            <div className="modal-actions">
              <button className="primary-btn" disabled={busy} onClick={() => void saveEdit()}>ط­ظپط¸ ط§ظ„طھط¹ط¯ظٹظ„ط§طھ</button>
              <button className="ghost-btn" onClick={() => setEdit(null)}>ط¥ظ„ط؛ط§ط،</button>
            </div>
          </div>
        </div>
      )}
    </AppShell>
  );
}

