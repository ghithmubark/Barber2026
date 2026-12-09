"use client";

import { useEffect, useMemo, useState } from "react";
import { CloudOff, ClipboardList, Pencil, RefreshCw, Trash2, X } from "lucide-react";
import AppShell from "@/components/AppShell";
import StatusBadge from "@/components/StatusBadge";
import {
  deleteMyService, getMyServices, updateMyService, type ServiceItem,
} from "@/lib/api";
import { useAuthGuard } from "@/lib/authGuard";
import { useOnlineStatus } from "@/lib/connectivity";
import { downloadTable, printTableReport } from "@/lib/export";
import {
  listPendingOps, loadLocalServices, newOpId, queueOp, removeQueuedOps,
  storeLocalServices, syncNow, updateQueuedOp,
} from "@/lib/offlineStore";
import { shortDate } from "@/lib/reports";

const PAGE_SIZES = [10, 25, 50, 100];

export default function ServicesPage() {
  const user = useAuthGuard(["barber"]);
  const online = useOnlineStatus();
  const [items, setItems] = useState<ServiceItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState("all");
  const [size, setSize] = useState(25);
  const [page, setPage] = useState(1);
  const [pendingCount, setPendingCount] = useState(0);
  const [syncing, setSyncing] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [edit, setEdit] = useState<ServiceItem | null>(null);
  const [form, setForm] = useState({ employee_code: "", amount: "", service_type: "", note: "" });

  const load = async () => {
    if (!user) return;
    setLoading(true);
    const username = user.username;
    const local = await loadLocalServices(username).catch(() => [] as ServiceItem[]);
    let server: ServiceItem[] = [];
    if (online) {
      try { server = await getMyServices(); } catch { /* يعتمد على النسخة المحلية */ }
    }
    const merged = new Map<string, ServiceItem>();
    for (const item of [...local, ...server]) {
      const key = item.id < 0 ? item.service_number : String(item.id);
      if (!merged.has(key) || item.id > 0) merged.set(key, item);
    }
    setItems(Array.from(merged.values()).sort((a, b) =>
      (b.submitted_at || "").localeCompare(a.submitted_at || "")));
    setPendingCount((await listPendingOps(username).catch(() => [])).length);
    setLoading(false);
  };

  useEffect(() => { void load(); }, [user?.id, online]);

  const filtered = useMemo(() => {
    const needle = search.trim().toLowerCase();
    return items.filter((item) => {
      if (status !== "all" && item.status !== status) return false;
      if (!needle) return true;
      return [item.service_number, item.employee_code, item.employee_name_snapshot, item.service_type]
        .some((value) => (value || "").toLowerCase().includes(needle));
    });
  }, [items, search, status]);

  const pageCount = Math.max(1, Math.ceil(filtered.length / size));
  const current = Math.min(page, pageCount);
  const rows = filtered.slice((current - 1) * size, current * size);
  const headers = ["رقم العملية", "التاريخ", "الموظف", "الكود", "الخدمة", "المبلغ", "الحالة", "ملاحظة"];
  const tableRows = filtered.map((r) => [
    r.service_number, shortDate(r.submitted_at), r.employee_name_snapshot || "—",
    r.employee_code, r.service_type, Number(r.amount).toFixed(2),
    r.status === "approved" ? "معتمدة" : r.status === "rejected" ? "مرفوضة" : "بانتظار الاعتماد",
    r.note || "—",
  ]);

  const doSync = async () => {
    if (!user || !online) return;
    setSyncing(true); setError(""); setNotice("");
    try {
      const result = await syncNow(user.username);
      setNotice(`تمت المزامنة: ${result.applied} عملية، ${result.skipped} مكررة، ${result.errors.length} أخطاء.`);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "تعذّر الاتصال بالخادم.");
    } finally {
      setSyncing(false);
    }
  };

  const openEdit = (item: ServiceItem) => {
    setEdit(item);
    setForm({
      employee_code: item.employee_code,
      amount: String(item.amount),
      service_type: item.service_type,
      note: item.note || "",
    });
  };

  const saveEdit = async () => {
    if (!user || !edit) return;
    const username = user.username;
    const amount = Number(form.amount);
    if (!form.employee_code.trim() || !Number.isFinite(amount)) { setError("أدخل الكود والمبلغ بشكل صحيح."); return; }
    setError("");
    const payload = {
      employee_code: form.employee_code.trim(), amount,
      service_type: form.service_type, note: form.note || undefined,
    };
    try {
      if (edit.id < 0) {
        const local = await loadLocalServices(username);
        const updated = local.map((s) => s.id === edit.id ? { ...s, ...payload } : s);
        await storeLocalServices(username, updated);
        await updateQueuedOp(username, edit.service_number, payload);
      } else if (online) {
        await updateMyService(edit.id, payload);
      } else {
        await queueOp(username, {
          op_id: newOpId(), kind: "service.update", entity_id: String(edit.id), payload,
        });
        const local = await loadLocalServices(username);
        await storeLocalServices(username, local.map((s) => s.id === edit.id ? { ...s, ...payload } : s));
      }
      setEdit(null);
      setNotice("تم حفظ التعديل.");
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "تعذّر حفظ التعديل.");
    }
  };

  const remove = async (item: ServiceItem) => {
    if (!user) return;
    const username = user.username;
    setError("");
    try {
      if (item.id < 0) {
        const local = await loadLocalServices(username);
        await storeLocalServices(username, local.filter((s) => s.id !== item.id));
        await removeQueuedOps(username, item.service_number);
      } else if (online) {
        await deleteMyService(item.id);
      } else {
        await queueOp(username, {
          op_id: newOpId(), kind: "service.delete", entity_id: String(item.id), payload: {},
        });
        const local = await loadLocalServices(username);
        await storeLocalServices(username, local.filter((s) => s.id !== item.id));
      }
      setNotice("تم حذف العملية.");
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "تعذّر حذف العملية.");
    }
  };

  return (
    <AppShell user={user} title="عملياتي" subtitle="سجل عمليات الحلاقة — يعمل أيضاً دون إنترنت">
      {notice && <div className="alert success">{notice}</div>}
      {error && <div className="alert danger">{error}</div>}

      {!online && (
        <div className="alert warning"><CloudOff size={15} /> أنت تعمل دون إنترنت — تُحفظ العمليات محلياً وتُزامن تلقائياً عند الاتصال.</div>
      )}
      {pendingCount > 0 && (
        <div className="alert warning">
          لديك {pendingCount} عملية محلية بانتظار المزامنة.
          {online && <button className="secondary-btn btn-sm" style={{ marginInlineStart: 10 }} disabled={syncing} onClick={() => void doSync()}><RefreshCw size={14} /> مزامنة الآن</button>}
        </div>
      )}

      <div className="stats-grid">
        <div className="metric primary"><div className="metric-label">كل العمليات</div><div className="metric-value">{items.length}</div></div>
        <div className="metric good"><div className="metric-label">معتمدة</div><div className="metric-value">{items.filter((i) => i.status === "approved").length}</div></div>
        <div className="metric warn"><div className="metric-label">بانتظار</div><div className="metric-value">{items.filter((i) => i.status === "pending").length}</div></div>
        <div className="metric"><div className="metric-label">الإجمالي</div><div className="metric-value">{items.reduce((s, i) => s + Number(i.amount || 0), 0).toFixed(2)}</div></div>
      </div>

      <div className="filters">
        <input className="input" placeholder="بحث برقم العملية أو كود الموظف" value={search} onChange={(e) => { setSearch(e.target.value); setPage(1); }} />
        <div className="chips" style={{ margin: 0 }}>
          {[["all", "الكل"], ["approved", "معتمدة"], ["pending", "بانتظار"], ["rejected", "مرفوضة"]].map(([key, label]) => (
            <button key={key} className={`chip ${status === key ? "active" : ""}`} onClick={() => { setStatus(key); setPage(1); }}>{label}</button>
          ))}
        </div>
        <div className="section-spacer" />
        {online && <button className="secondary-btn btn-sm" disabled={syncing} onClick={() => void doSync()}><RefreshCw size={14} /> مزامنة</button>}
        <button className="secondary-btn btn-sm" onClick={() => downloadTable("عملياتي.xls", "عمليات الحلاقة", headers, tableRows)}>Excel</button>
        <button className="secondary-btn btn-sm" onClick={() => printTableReport("عمليات الحلاقة", headers, tableRows)}>PDF</button>
      </div>

      <div className="table-card">
        <div className="table-scroll">
          <table className="table">
            <thead><tr>{headers.map((h) => <th key={h}>{h}</th>)}<th>إجراءات</th></tr></thead>
            <tbody>
              {!loading && rows.length === 0 && <tr><td colSpan={headers.length + 1}><div className="empty"><ClipboardList size={30} /><div>لا توجد عمليات مطابقة</div></div></td></tr>}
              {loading && <tr><td colSpan={headers.length + 1}><div className="skeleton" style={{ height: 20 }} /></td></tr>}
              {rows.map((row) => (
                <tr key={row.id} className={row.status === "rejected" ? "row-rejected" : row.status === "pending" ? "row-pending" : ""}>
                  <td><strong>{row.service_number}</strong>{row.id < 0 && <span className="status status-pending" style={{ marginInlineStart: 6 }}>محلي</span>}</td>
                  <td>{shortDate(row.submitted_at)}</td>
                  <td>{row.employee_name_snapshot || "—"}</td>
                  <td>{row.employee_code}</td>
                  <td>{row.service_type}</td>
                  <td><strong>{Number(row.amount).toFixed(2)}</strong></td>
                  <td><StatusBadge status={row.status} /></td>
                  <td>{row.note || row.decided_note || "—"}</td>
                  <td>
                    {row.status === "pending" ? (
                      <div className="table-actions">
                        <button className="secondary-btn btn-sm" onClick={() => openEdit(row)}><Pencil size={13} /> تعديل</button>
                        <button className="danger-btn btn-sm" onClick={() => void remove(row)}><Trash2 size={13} /></button>
                      </div>
                    ) : "—"}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="table-pager">
          <span>{filtered.length} عملية</span>
          <div className="spacer" />
          <select className="select" style={{ width: 80 }} value={size} onChange={(e) => { setSize(Number(e.target.value)); setPage(1); }}>
            {PAGE_SIZES.map((n) => <option key={n} value={n}>{n}</option>)}
          </select>
          <button className="ghost-btn btn-sm" disabled={current <= 1} onClick={() => setPage(current - 1)}>السابق</button>
          <span>صفحة {current} / {pageCount}</span>
          <button className="ghost-btn btn-sm" disabled={current >= pageCount} onClick={() => setPage(current + 1)}>التالي</button>
        </div>
      </div>

      {edit && (
        <div className="modal-backdrop" onClick={() => setEdit(null)}>
          <div className="modal" onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true">
            <div className="modal-head"><h3>تعديل العملية {edit.service_number}</h3><div className="section-spacer" /><button className="icon-btn" onClick={() => setEdit(null)} aria-label="إغلاق"><X size={16} /></button></div>
            <div className="modal-body">
              <div className="form-grid">
                <div className="field"><label>كود الموظف</label><input className="input" value={form.employee_code} onChange={(e) => setForm({ ...form, employee_code: e.target.value })} /></div>
                <div className="field"><label>المبلغ</label><input className="input" type="number" min="0" step="0.01" value={form.amount} onChange={(e) => setForm({ ...form, amount: e.target.value })} /></div>
                <div className="field"><label>نوع الخدمة</label><input className="input" value={form.service_type} onChange={(e) => setForm({ ...form, service_type: e.target.value })} /></div>
                <div className="field full"><label>ملاحظة</label><textarea className="textarea" value={form.note} onChange={(e) => setForm({ ...form, note: e.target.value })} /></div>
              </div>
            </div>
            <div className="modal-actions">
              <button className="primary-btn" onClick={() => void saveEdit()}>حفظ التعديلات</button>
              <button className="ghost-btn" onClick={() => setEdit(null)}>إلغاء</button>
            </div>
          </div>
        </div>
      )}
    </AppShell>
  );
}
