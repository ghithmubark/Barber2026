"use client";

import { useEffect, useMemo, useState } from "react";
import { Pencil, RefreshCw, Trash2, UserPlus, Users, X } from "lucide-react";
import AppShell from "@/components/AppShell";
import {
  addAdminUser, addBarber, addEmployee, deleteAdminUser, deleteBarber, deleteEmployee,
  getAdminBarbers, getAdminEmployees, getAdminOptions, getAdminUsers, importEmployees,
  reset2fa, updateAdminUser, updateBarber, updateEmployee,
  type Employee, type Options, type User,
} from "@/lib/api";
import { useAuthGuard } from "@/lib/authGuard";

type Tab = "barbers" | "employees" | "users";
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
        {([["barbers", "الحلاقون"], ["employees", "الموظفون"], ["users", "المستخدمون"]] as Array<[Tab, string]>).map(([key, label]) => (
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
                          <button className="secondary-btn btn-sm" onClick={() => setEdit({ type: "barber", item: b })}><Pencil size={13} /> تعديل</button>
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
                          <button className="secondary-btn btn-sm" onClick={() => setEdit({ type: "employee", item: e })}><Pencil size={13} /> تعديل</button>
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
                          <button className="secondary-btn btn-sm" onClick={() => setEdit({ type: "user", item: u })}><Pencil size={13} /> تعديل</button>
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

      {edit && (
        <div className="modal-backdrop" onClick={() => !busy && setEdit(null)}>
          <div className="modal" onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true">
            <div className="modal-head">
              <h3>تعديل {edit.type === "barber" ? "الحلاق" : edit.type === "employee" ? "الموظف" : "المستخدم"}</h3>
              <div className="section-spacer" />
              <button className="icon-btn" onClick={() => setEdit(null)} aria-label="إغلاق"><X size={16} /></button>
            </div>
            <div className="modal-body">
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
