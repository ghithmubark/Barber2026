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
import {
  nativeCanSendSms, nativeListSmsSubscriptions, nativeSendSms, type SmsSubscription,
} from "@/lib/nativeBridge";

type Tab = "barbers" | "employees" | "users" | "sms" | "accounts";

const now = new Date();
const CURRENT_MONTH = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;

const SMS_STATUS_LABEL: Record<string, string> = {
  sent: "أُرسلت", pending: "بانتظار الإرسال", failed: "فشلت", no_phone: "بلا رقم هاتف",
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
  const [smsSims, setSmsSims] = useState<SmsSubscription[]>([]);
  const [smsSimId, setSmsSimId] = useState<string>(() => {
    if (typeof window === "undefined") return "";
    return window.localStorage.getItem("salon_sms_subscription") || "";
  });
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
      setError(err instanceof Error ? err.message : "تعذّر تحميل البيانات.");
    }
  };

  useEffect(() => { if (user) void load(); }, [user?.id, search]);

  useEffect(() => {
    if (!user) return;
    if (tab === "sms") {
      void getSmsSettings().then(setSmsSettings).catch(() => {});
      void getSmsMessages(smsFilter).then(setSmsMessages).catch(() => {});
      void nativeListSmsSubscriptions().then((sims) => {
        setSmsSims(sims);
        if (sims.length > 0 && !sims.some((s) => String(s.subscriptionId) === smsSimId)) {
          const first = String(sims[0].subscriptionId);
          setSmsSimId(first);
          try { window.localStorage.setItem("salon_sms_subscription", first); } catch {}
        }
      });
    }
  }, [tab, user?.id, smsFilter]);

  const chooseSim = (value: string) => {
    setSmsSimId(value);
    try { window.localStorage.setItem("salon_sms_subscription", value); } catch {}
  };

  const simId = smsSimId ? Number(smsSimId) : undefined;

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
    if (!Number.isFinite(amount) || amount <= 0) { setError("أدخل مبلغاً صحيحاً للسداد."); return; }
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
    }, "تم تسجيل السداد وتحديث الحساب.");
  };

  const sendFromDevice = async () => {
    setDeviceSending(true);
    setError("");
    setNotice("");
    try {
      const pending = await getSmsMessages("pending");
      const withPhone = pending.filter((message) => message.phone);
      if (pending.length === 0) {
        setNotice("لا توجد رسائل معلقة للإرسال — اعتمد عملية أولاً.");
        return;
      }
      if (withPhone.length === 0) {
        setNotice("الرسائل المعلقة بلا أرقام هواتف — أضف رقم هاتف الموظف من تبويب الموظفين ثم أعد الإرسال.");
        return;
      }
      if (!(await nativeCanSendSms())) {
        setError("إرسال SMS من الشريحة يعمل داخل تطبيق Android المثبّت (APK حديث) على جهاز به شريحة. ثبّت APK 1.0.3.");
        return;
      }
      let ok = 0;
      let fail = 0;
      let lastError = "";
      for (const message of withPhone) {
        const result = await nativeSendSms(message.phone as string, message.body, simId);
        if (result.ok) {
          await markSmsSent(message.id);
          ok += 1;
        } else {
          fail += 1;
          lastError = result.error || "";
        }
      }
      setSmsMessages(await getSmsMessages(smsFilter));
      setNotice(
        `قبلت الشبكة ${ok} رسالة من شريحة الجهاز${fail ? `، وفشلت ${fail}${lastError ? ` (${lastError})` : ""}` : ""}.`,
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : "تعذّر الإرسال من الجهاز.");
    } finally {
      setDeviceSending(false);
    }
  };

  const sendOneFromDevice = async (message: SmsMessage) => {
    setError("");
    if (!message.phone) { setError("لا يوجد رقم هاتف لهذه الرسالة."); return; }
    if (!(await nativeCanSendSms())) {
      setError("إرسال SMS من الشريحة يعمل داخل تطبيق Android المثبّت (APK حديث) على جهاز به شريحة.");
      return;
    }
    const result = await nativeSendSms(message.phone, message.body, simId);
    if (result.ok) {
      await markSmsSent(message.id);
      setSmsMessages(await getSmsMessages(smsFilter));
      setNotice("قبلت الشبكة الرسالة من شريحة الجهاز.");
    } else {
      setError(`تعذّر الإرسال: ${result.error || "تحقق من الإذن والشريحة والرصيد"}`);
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
    }, "تم حفظ إعدادات SMS.");
  };

  const run = async (action: () => Promise<unknown>, success: string) => {
    setBusy(true); setError(""); setNotice("");
    try {
      await action();
      setNotice(success);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "تعذّر تنفيذ العملية.");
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
      }, "تم حفظ بيانات الحلاق.");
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
      }, "تم حفظ بيانات الموظف.");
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
      }, "تم حفظ بيانات المستخدم.");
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
    <AppShell user={user} title="إدارة النظام" subtitle="الحلاقون، الموظفون، والمستخدمون">
      {error && <div className="alert danger">{error}</div>}
      {notice && <div className="alert success">{notice}</div>}

      <div className="chips" style={{ marginBottom: 16 }}>
        {([["barbers", "الحلاقون"], ["employees", "الموظفون"], ["users", "المستخدمون"], ["sms", "رسائل SMS"], ["accounts", "الحسابات والسداد"]] as Array<[Tab, string]>).map(([key, label]) => (
          <button key={key} className={`chip ${tab === key ? "active" : ""}`} onClick={() => setTab(key)}>{label}</button>
        ))}
        <div className="section-spacer" />
        <button className="secondary-btn btn-sm" onClick={() => void load()}><RefreshCw size={14} /> تحديث</button>
      </div>

      {tab === "barbers" && (
        <>
          <div className="section-head"><h3 className="section-title">إضافة حلاق</h3></div>
          <div className="form-panel card" style={{ marginBottom: 18 }}>
            <div className="form-grid">
              <div className="field"><label>اسم المستخدم</label><input className="input" value={barberForm.username} onChange={(e) => setBarberForm({ ...barberForm, username: e.target.value })} /></div>
              <div className="field"><label>الاسم الكامل</label><input className="input" value={barberForm.full_name} onChange={(e) => setBarberForm({ ...barberForm, full_name: e.target.value })} /></div>
              <div className="field"><label>كود الحلاق</label><input className="input" value={barberForm.barber_code} onChange={(e) => setBarberForm({ ...barberForm, barber_code: e.target.value })} placeholder="BRB-003" /></div>
              <div className="field"><label>كلمة المرور</label><input className="input" type="password" value={barberForm.password} onChange={(e) => setBarberForm({ ...barberForm, password: e.target.value })} /></div>
            </div>
            <button className="primary-btn" disabled={busy || !barberForm.username || !barberForm.password || !barberForm.barber_code}
              onClick={() => run(async () => {
                await addBarber(barberForm);
                setBarberForm({ username: "", full_name: "", password: "", barber_code: "" });
              }, "تمت إضافة الحلاق — يجب تغيير كلمة المرور عند أول دخول.")}><UserPlus size={15} /> إضافة</button>
          </div>

          <div className="table-card">
            <div className="table-scroll">
              <table className="table">
                <thead><tr><th>الاسم</th><th>اسم المستخدم</th><th>الكود</th><th>الحالة</th><th>2FA</th><th>إجراءات</th></tr></thead>
                <tbody>
                  {barbers.length === 0 && <tr><td colSpan={6}><div className="empty">لا يوجد حلاقون</div></td></tr>}
                  {barbers.map((b) => (
                    <tr key={b.id}>
                      <td><strong>{b.full_name}</strong></td><td>{b.username}</td><td>{b.barber_code || "—"}</td>
                      <td><span className={`status ${b.is_active ? "status-approved" : "status-rejected"}`}>{b.is_active ? "نشط" : "معطّل"}</span></td>
                      <td>{b.totp_enabled ? "مفعّل" : "—"}</td>
                      <td>
                        <div className="table-actions">
                          <button className="secondary-btn btn-sm" onClick={() => openEdit({ type: "barber", item: b })}><Pencil size={13} /> تعديل</button>
                          <button className="ghost-btn btn-sm" onClick={() => void run(() => updateBarber(b.id, { is_active: !b.is_active }), "تم تحديث الحالة.")}>{b.is_active ? "تعطيل" : "تفعيل"}</button>
                          <button className="danger-btn btn-sm" onClick={() => void run(() => deleteBarber(b.id), "تم حذف الحلاق.")}><Trash2 size={13} /></button>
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
          <div className="section-head"><h3 className="section-title">إضافة موظف</h3></div>
          <div className="form-panel card" style={{ marginBottom: 18 }}>
            <div className="form-grid">
              <div className="field"><label>كود الموظف *</label><input className="input" value={employeeForm.employee_code} onChange={(e) => setEmployeeForm({ ...employeeForm, employee_code: e.target.value })} /></div>
              <div className="field"><label>الاسم *</label><input className="input" value={employeeForm.name} onChange={(e) => setEmployeeForm({ ...employeeForm, name: e.target.value })} /></div>
              <div className="field"><label>رقم الهاتف</label><input className="input" dir="ltr" value={employeeForm.phone} onChange={(e) => setEmployeeForm({ ...employeeForm, phone: e.target.value })} placeholder="05xxxxxxxx" /></div>
              <div className="field"><label>الإدارة</label><input className="input" value={employeeForm.department_name} onChange={(e) => setEmployeeForm({ ...employeeForm, department_name: e.target.value })} list="admin-departments" />
                <datalist id="admin-departments">{options.departments.map((d) => <option key={d} value={d} />)}</datalist>
              </div>
              <div className="field"><label>الشركة</label><input className="input" value={employeeForm.company_name} onChange={(e) => setEmployeeForm({ ...employeeForm, company_name: e.target.value })} list="admin-companies" />
                <datalist id="admin-companies">{options.companies.map((d) => <option key={d} value={d} />)}</datalist>
              </div>
              <div className="field"><label>الوظيفة</label><input className="input" value={employeeForm.job_title} onChange={(e) => setEmployeeForm({ ...employeeForm, job_title: e.target.value })} list="admin-jobs" />
                <datalist id="admin-jobs">{options.job_titles.map((d) => <option key={d} value={d} />)}</datalist>
              </div>
            </div>
            <button className="primary-btn" disabled={busy || !employeeForm.employee_code || !employeeForm.name}
              onClick={() => run(async () => {
                await addEmployee(employeeForm);
                setEmployeeForm({ employee_code: "", name: "", department_name: "", company_name: "", job_title: "", phone: "" });
              }, "تمت إضافة الموظف.")}><UserPlus size={15} /> إضافة موظف</button>
          </div>

          <div className="card" style={{ marginBottom: 16 }}>
            <div className="section-head"><h3 className="section-title">استيراد الموظفين</h3></div>
            <p style={{ color: "var(--muted)", fontSize: 13, marginTop: 0 }}>
              ملف CSV أو Excel بالأعمدة: employee_code, name, job_title, department_name, company_name, phone
            </p>
            <input type="file" accept=".csv,.xlsx,.xlsm" className="input"
              onChange={async (e) => {
                const file = e.target.files?.[0];
                if (!file) return;
                await run(async () => {
                  const result = await importEmployees(file);
                  setNotice(`تم الاستيراد: ${result.created} جديد، ${result.updated} محدّث، ${result.skipped.length} مرفوض.`);
                }, "تم الاستيراد.");
                e.target.value = "";
              }} />
          </div>

          <div className="filters">
            <input className="input" placeholder="بحث بالكود أو الاسم أو الهاتف" value={search} onChange={(e) => { setSearch(e.target.value); setEmployeePage(1); }} />
            <span style={{ color: "var(--muted)", fontSize: 12 }}>{employees.length} موظف</span>
          </div>
          <div className="table-card">
            <div className="table-scroll">
              <table className="table">
                <thead><tr><th>الكود</th><th>الاسم</th><th>رقم الهاتف</th><th>الإدارة</th><th>الشركة</th><th>الوظيفة</th><th>إجراءات</th></tr></thead>
                <tbody>
                  {employeeRows.length === 0 && <tr><td colSpan={7}><div className="empty"><Users size={28} /><div>لا يوجد موظفون</div></div></td></tr>}
                  {employeeRows.map((e) => (
                    <tr key={e.id}>
                      <td><strong>{e.employee_code}</strong></td>
                      <td>{e.name}</td>
                      <td dir="ltr" style={{ textAlign: "right" }}>{e.phone || "—"}</td>
                      <td>{e.department_name || "—"}</td>
                      <td>{e.company_name || "—"}</td>
                      <td>{e.job_title || "—"}</td>
                      <td>
                        <div className="table-actions">
                          <button className="secondary-btn btn-sm" onClick={() => openEdit({ type: "employee", item: e })}><Pencil size={13} /> تعديل</button>
                          <button className="danger-btn btn-sm" onClick={() => void run(() => deleteEmployee(e.id), "تم حذف الموظف.")}><Trash2 size={13} /></button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="table-pager">
              <span>صفحة {currentEmployeePage} من {employeePageCount} · {employees.length} موظف</span>
              <div className="spacer" />
              <select className="select" style={{ width: 80 }} value={employeeSize} onChange={(e) => { setEmployeeSize(Number(e.target.value)); setEmployeePage(1); }}>
                {PAGE_SIZES.map((n) => <option key={n} value={n}>{n}</option>)}
              </select>
              <button className="ghost-btn btn-sm" disabled={currentEmployeePage <= 1} onClick={() => setEmployeePage(currentEmployeePage - 1)}>السابق</button>
              <button className="ghost-btn btn-sm" disabled={currentEmployeePage >= employeePageCount} onClick={() => setEmployeePage(currentEmployeePage + 1)}>التالي</button>
            </div>
          </div>
        </>
      )}

      {tab === "users" && (
        <>
          <div className="section-head"><h3 className="section-title">إضافة مستخدم إداري</h3></div>
          <div className="form-panel card" style={{ marginBottom: 18 }}>
            <div className="form-grid">
              <div className="field"><label>اسم المستخدم</label><input className="input" value={userForm.username} onChange={(e) => setUserForm({ ...userForm, username: e.target.value })} /></div>
              <div className="field"><label>الاسم الكامل</label><input className="input" value={userForm.full_name} onChange={(e) => setUserForm({ ...userForm, full_name: e.target.value })} /></div>
              <div className="field"><label>الدور</label>
                <select className="select" value={userForm.role} onChange={(e) => setUserForm({ ...userForm, role: e.target.value })}>
                  <option value="supervisor">مدير الصالون</option><option value="admin">مدير النظام</option><option value="viewer">مستعرض</option>
                </select>
              </div>
              <div className="field"><label>كلمة المرور</label><input className="input" type="password" value={userForm.password} onChange={(e) => setUserForm({ ...userForm, password: e.target.value })} /></div>
            </div>
            <button className="primary-btn" disabled={busy || !userForm.username || !userForm.password}
              onClick={() => run(async () => {
                await addAdminUser(userForm);
                setUserForm({ username: "", full_name: "", password: "", role: "supervisor" });
              }, "تمت إضافة المستخدم.")}><UserPlus size={15} /> إضافة</button>
          </div>

          <div className="table-card">
            <div className="table-scroll">
              <table className="table">
                <thead><tr><th>الاسم</th><th>اسم المستخدم</th><th>الدور</th><th>الحالة</th><th>إجراءات</th></tr></thead>
                <tbody>
                  {users.length === 0 && <tr><td colSpan={5}><div className="empty">لا يوجد مستخدمون</div></td></tr>}
                  {users.map((u) => (
                    <tr key={u.id}>
                      <td><strong>{u.full_name}</strong></td><td>{u.username}</td><td>{u.role}</td>
                      <td><span className={`status ${u.is_active ? "status-approved" : "status-rejected"}`}>{u.is_active ? "نشط" : "معطّل"}</span></td>
                      <td>
                        <div className="table-actions">
                          <button className="secondary-btn btn-sm" onClick={() => openEdit({ type: "user", item: u })}><Pencil size={13} /> تعديل</button>
                          <button className="ghost-btn btn-sm" onClick={() => void run(() => updateAdminUser(u.id, { is_active: !u.is_active }), "تم تحديث الحالة.")}>{u.is_active ? "تعطيل" : "تفعيل"}</button>
                          <button className="ghost-btn btn-sm" onClick={() => void run(() => reset2fa(u.id), "تمت إعادة ضبط 2FA.")}>إعادة 2FA</button>
                          <button className="danger-btn btn-sm" onClick={() => void run(() => deleteAdminUser(u.id), "تم حذف المستخدم.")}><Trash2 size={13} /></button>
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
          <div className="section-head"><h3 className="section-title">إعدادات بوابة الرسائل النصية</h3></div>
          {!smsSettings ? (
            <div className="skeleton" style={{ height: 200 }} />
          ) : (
            <div className="form-panel card" style={{ marginBottom: 18 }}>
              <div className="form-grid">
                <div className="field">
                  <label>حالة الإرسال</label>
                  <select className="select" value={smsSettings.enabled ? "1" : "0"} onChange={(e) => setSmsSettings({ ...smsSettings, enabled: e.target.value === "1" })}>
                    <option value="1">مفعّل</option><option value="0">معطّل (تسجيل فقط)</option>
                  </select>
                </div>
                <div className="field">
                  <label>مزوّد الخدمة</label>
                  <select className="select" value={smsSettings.provider} onChange={(e) => setSmsSettings({ ...smsSettings, provider: e.target.value })}>
                    <option value="generic_http">HTTP عام (بوابة محلية)</option>
                    <option value="twilio">Twilio</option>
                    <option value="device_sms">SMS من شريحة الهاتف (التطبيق)</option>
                    <option value="log">تسجيل فقط</option>
                  </select>
                </div>
                <div className="field">
                  <label>عنوان البوابة (API URL)</label>
                  <input className="input" dir="ltr" value={smsSettings.api_url} onChange={(e) => setSmsSettings({ ...smsSettings, api_url: e.target.value })} placeholder="https://sms-provider.example/api/send" />
                </div>
                <div className="field">
                  <label>مفتاح API</label>
                  <input className="input" dir="ltr" type="password" value={smsForm.api_key} onChange={(e) => setSmsForm({ ...smsForm, api_key: e.target.value })} placeholder={smsSettings.api_key_set ? "محفوظ مسبقاً — اتركه فارغاً للإبقاء" : "أدخل المفتاح"} />
                </div>
                <div className="field">
                  <label>اسم المرسل</label>
                  <input className="input" value={smsSettings.sender} onChange={(e) => setSmsSettings({ ...smsSettings, sender: e.target.value })} />
                </div>
                {smsSettings.provider === "device_sms" && (
                  <div className="field">
                    <label>الشريحة المرسلة</label>
                    <select className="select" value={smsSimId} onChange={(e) => chooseSim(e.target.value)}>
                      {smsSims.length === 0 && <option value="">الشريحة الافتراضية</option>}
                      {smsSims.map((sim) => (
                        <option key={sim.subscriptionId} value={String(sim.subscriptionId)}>
                          {sim.carrierName || sim.displayName || `شريحة ${sim.simSlotIndex + 1}`} (شريحة {sim.simSlotIndex + 1})
                        </option>
                      ))}
                    </select>
                    <span className="hint">عند تعدد الشرائح اختر الشريحة التي تحمل رصيد الرسائل.</span>
                  </div>
                )}
                <div className="field full">
                  <label>قالب رسالة الاعتماد</label>
                  <textarea className="textarea" value={smsSettings.approved_template} onChange={(e) => setSmsSettings({ ...smsSettings, approved_template: e.target.value })} />
                  <span className="hint">المتغيرات: {"{name} {amount} {total} {code}"} — total هو إجمالي الشهر.</span>
                </div>
                <div className="field full">
                  <label>قالب رسالة السداد</label>
                  <textarea className="textarea" value={smsSettings.payment_template} onChange={(e) => setSmsSettings({ ...smsSettings, payment_template: e.target.value })} />
                  <span className="hint">المتغيرات: {"{name} {amount} {balance} {total} {code}"}</span>
                </div>
              </div>
              <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
                <button className="primary-btn" disabled={busy || user?.role !== "admin"} onClick={() => void saveSmsSettings()}>حفظ الإعدادات</button>
                {user?.role !== "admin" && <span style={{ color: "var(--muted)", fontSize: 12 }}>التعديل متاح لمدير النظام فقط.</span>}
                {smsSettings.provider === "device_sms" && (
                  <button className="secondary-btn" disabled={deviceSending} onClick={() => void sendFromDevice()}>
                    إرسال المعلّق من شريحة هذا الجهاز
                  </button>
                )}
              </div>
              <p style={{ color: "var(--muted)", fontSize: 12, margin: 0 }}>
                الإعدادات تُدخل هنا يدوياً من بيانات مزوّد خدمة الرسائل (بوابة SMS). لا يوجد ربط تلقائي للهاتف.
                اختر «SMS من شريحة الهاتف» فقط عند استخدام تطبيق الجوال على جهاز به شريحة، ثم اضغط «إرسال المعلّق من شريحة هذا الجهاز».
              </p>
            </div>
          )}

          <div className="section-head">
            <h3 className="section-title">سجل الرسائل</h3>
            <div className="section-spacer" />
            <select className="select" style={{ width: 160 }} value={smsFilter} onChange={(e) => setSmsFilter(e.target.value)}>
              <option value="all">الكل</option><option value="sent">أُرسلت</option>
              <option value="pending">بانتظار</option><option value="failed">فشلت</option>
              <option value="no_phone">بلا رقم هاتف</option>
            </select>
          </div>
          <div className="table-card">
            <div className="table-scroll">
              <table className="table">
                <thead><tr><th>الموظف</th><th>الهاتف</th><th>النص</th><th>الحالة</th><th>التاريخ</th><th>إجراء</th></tr></thead>
                <tbody>
                  {smsMessages.length === 0 && <tr><td colSpan={6}><div className="empty">لا توجد رسائل</div></td></tr>}
                  {smsMessages.map((m) => (
                    <tr key={m.id}>
                      <td>{m.employee_name || m.employee_code}<small><br />{m.employee_code}</small></td>
                      <td dir="ltr">{m.phone || "—"}</td>
                      <td style={{ whiteSpace: "normal", minWidth: 260 }}>{m.body}</td>
                      <td>
                        <span className={`status ${m.status === "sent" ? "status-approved" : m.status === "failed" || m.status === "no_phone" ? "status-rejected" : "status-pending"}`}>
                          {SMS_STATUS_LABEL[m.status] || m.status}
                        </span>
                        {m.error && <small style={{ display: "block", color: "var(--danger)" }}>{m.error}</small>}
                      </td>
                      <td>{new Date(m.created_at).toLocaleString("ar-EG-u-nu-latn", { dateStyle: "short", timeStyle: "short" })}</td>
                      <td>
                        <div className="table-actions">
                          {m.status !== "sent" && m.phone && (
                            <button className="secondary-btn btn-sm" disabled={busy} onClick={() => void run(async () => {
                              await resendSms(m.id);
                              setSmsMessages(await getSmsMessages(smsFilter));
                            }, "تمت إعادة الإرسال.")}>إعادة إرسال</button>
                          )}
                          {smsSettings?.provider === "device_sms" && m.status !== "sent" && m.phone && (
                            <button className="primary-btn btn-sm" onClick={() => void sendOneFromDevice(m)}>إرسال من الجهاز</button>
                          )}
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

      {tab === "accounts" && (
        <>
          <div className="stats-grid">
            <div className="metric primary"><div className="metric-label">إجمالي المستحق</div><div className="metric-value">{accounts?.totals.charged.toFixed(2) || "0.00"}</div><div className="metric-foot">شهر {accountMonth}</div></div>
            <div className="metric good"><div className="metric-label">المسدَّد</div><div className="metric-value">{accounts?.totals.paid.toFixed(2) || "0.00"}</div></div>
            <div className="metric warn"><div className="metric-label">المتبقي</div><div className="metric-value">{accounts?.totals.balance.toFixed(2) || "0.00"}</div></div>
            <div className="metric"><div className="metric-label">الموظفون</div><div className="metric-value">{accounts?.totals.employees || 0}</div></div>
          </div>

          <div className="filters">
            <input className="input" type="month" value={accountMonth} onChange={(e) => setAccountMonth(e.target.value || CURRENT_MONTH)} />
            <input className="input" placeholder="بحث بالكود أو الاسم" value={accountSearch} onChange={(e) => setAccountSearch(e.target.value)} />
          </div>

          <div className="table-card">
            <div className="table-scroll">
              <table className="table">
                <thead><tr><th>الكود</th><th>الاسم</th><th>الشركة</th><th>الهاتف</th><th>المستحق</th><th>المسدَّد</th><th>المتبقي</th><th>إجراء</th></tr></thead>
                <tbody>
                  {(accounts?.items || []).filter((r) => r.charged > 0 || r.paid > 0).slice(0, 300).map((row) => (
                    <tr key={row.employee_id} className={row.balance > 0 ? "row-pending" : ""}>
                      <td><strong>{row.employee_code}</strong></td>
                      <td>{row.name}</td>
                      <td>{row.company_name || "—"}</td>
                      <td dir="ltr">{row.phone || "—"}</td>
                      <td>{row.charged.toFixed(2)}</td>
                      <td>{row.paid.toFixed(2)}</td>
                      <td><strong>{row.balance.toFixed(2)}</strong></td>
                      <td><button className="secondary-btn btn-sm" onClick={() => void openPayment(row)}>تسديد</button></td>
                    </tr>
                  ))}
                  {(accounts?.items || []).every((r) => r.charged === 0 && r.paid === 0) && (
                    <tr><td colSpan={8}><div className="empty">لا توجد حسابات في هذا الشهر</div></td></tr>
                  )}
                </tbody>
              </table>
            </div>
            <div className="table-pager"><span>تظهر أول 300 حساب بالترتيب حسب المتبقي</span></div>
          </div>

          {paymentTarget && (
            <div className="modal-backdrop" onClick={() => setPaymentTarget(null)}>
              <div className="modal" onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true">
                <div className="modal-head">
                  <h3>سداد لحساب {paymentTarget.name}</h3>
                  <div className="section-spacer" />
                  <button className="icon-btn" onClick={() => setPaymentTarget(null)} aria-label="إغلاق"><X size={16} /></button>
                </div>
                <div className="modal-body">
                  <div className="detail-grid" style={{ marginBottom: 14 }}>
                    <div className="detail-item"><div className="k">المستحق</div><div className="v">{paymentTarget.charged.toFixed(2)}</div></div>
                    <div className="detail-item"><div className="k">المسدَّد</div><div className="v">{paymentTarget.paid.toFixed(2)}</div></div>
                    <div className="detail-item"><div className="k">المتبقي</div><div className="v">{paymentTarget.balance.toFixed(2)}</div></div>
                    <div className="detail-item"><div className="k">الشهر</div><div className="v">{accountMonth}</div></div>
                  </div>
                  <div className="form-grid">
                    <div className="field"><label>المبلغ المسدَّد</label><input className="input" type="number" min="0" step="0.01" value={paymentForm.amount} onChange={(e) => setPaymentForm({ ...paymentForm, amount: e.target.value })} /></div>
                    <div className="field"><label>ملاحظة</label><input className="input" value={paymentForm.note} onChange={(e) => setPaymentForm({ ...paymentForm, note: e.target.value })} placeholder="نقداً / تحويل..." /></div>
                    <div className="field full" style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
                      <input id="pay-sms" type="checkbox" checked={paymentForm.notify_sms} onChange={(e) => setPaymentForm({ ...paymentForm, notify_sms: e.target.checked })} />
                      <label htmlFor="pay-sms">إرسال رسالة SMS للموظف بإيصال السداد</label>
                    </div>
                  </div>
                  {payments.length > 0 && (
                    <div style={{ marginTop: 16 }}>
                      <div className="section-title" style={{ fontSize: 14, marginBottom: 6 }}>سداد سابق لهذا الشهر</div>
                      {payments.map((p) => (
                        <div key={p.id} className="rank-row">
                          <div className="rank-name" style={{ width: "auto", flex: 1 }}>{p.note || "سداد"}</div>
                          <div>{p.amount.toFixed(2)}</div>
                          <div className="rank-value">{new Date(p.paid_at).toLocaleDateString("ar-EG-u-nu-latn")}</div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
                <div className="modal-actions">
                  <button className="primary-btn" disabled={busy} onClick={() => void savePayment()}>حفظ السداد</button>
                  <button className="ghost-btn" onClick={() => setPaymentTarget(null)}>إلغاء</button>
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
              <h3>تعديل {edit.type === "barber" ? "الحلاق" : edit.type === "employee" ? "الموظف" : "المستخدم"}</h3>
              <div className="section-spacer" />
              <button className="icon-btn" onClick={() => setEdit(null)} aria-label="إغلاق"><X size={16} /></button>
            </div>
            <div className="modal-body">
              {error && <div className="alert danger">{error}</div>}
              <div className="form-grid">
                <div className="field">
                  <label>الاسم</label>
                  {edit.type === "employee" ? (
                    <input className="input" value={(edit.item as Employee).name || ""} onChange={(e) => editField("name", e.target.value)} />
                  ) : (
                    <input className="input" value={(edit.item as User).full_name || ""} onChange={(e) => editField("full_name", e.target.value)} />
                  )}
                </div>
                {edit.type === "employee" && (
                  <>
                    <div className="field"><label>كود الموظف</label><input className="input" value={(edit.item as Employee).employee_code || ""} onChange={(e) => editField("employee_code", e.target.value)} /></div>
                    <div className="field"><label>رقم الهاتف</label><input className="input" dir="ltr" value={(edit.item as Employee).phone || ""} onChange={(e) => editField("phone", e.target.value)} /></div>
                    <div className="field"><label>الإدارة</label><input className="input" value={(edit.item as Employee).department_name || ""} onChange={(e) => editField("department_name", e.target.value)} list="edit-departments" />
                      <datalist id="edit-departments">{options.departments.map((d) => <option key={d} value={d} />)}</datalist>
                    </div>
                    <div className="field"><label>الشركة</label><input className="input" value={(edit.item as Employee).company_name || ""} onChange={(e) => editField("company_name", e.target.value)} list="edit-companies" />
                      <datalist id="edit-companies">{options.companies.map((d) => <option key={d} value={d} />)}</datalist>
                    </div>
                    <div className="field"><label>الوظيفة</label><input className="input" value={(edit.item as Employee).job_title || ""} onChange={(e) => editField("job_title", e.target.value)} /></div>
                  </>
                )}
                {edit.type === "barber" && (
                  <div className="field"><label>كود الحلاق</label><input className="input" value={edit.item.barber_code || ""} onChange={(e) => editField("barber_code", e.target.value)} /></div>
                )}
                {edit.type === "user" && (
                  <div className="field"><label>الدور</label>
                    <select className="select" value={edit.item.role} onChange={(e) => editField("role", e.target.value)}>
                      <option value="supervisor">مدير الصالون</option><option value="admin">مدير النظام</option><option value="viewer">مستعرض</option>
                    </select>
                  </div>
                )}
                <div className="field">
                  <label>الحالة</label>
                  <select className="select" value={edit.item.is_active === false ? "0" : "1"} onChange={(e) => editField("is_active", e.target.value === "1")}>
                    <option value="1">نشط</option><option value="0">معطّل</option>
                  </select>
                </div>
              </div>
            </div>
            <div className="modal-actions">
              <button className="primary-btn" disabled={busy} onClick={() => void saveEdit()}>حفظ التعديلات</button>
              <button className="ghost-btn" onClick={() => setEdit(null)}>إلغاء</button>
            </div>
          </div>
        </div>
      )}
    </AppShell>
  );
}

