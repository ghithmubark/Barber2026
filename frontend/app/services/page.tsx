"use client";

import { useEffect, useMemo, useState } from "react";
import { ClipboardList } from "lucide-react";
import AppShell from "@/components/AppShell";
import StatusBadge from "@/components/StatusBadge";
import { getMyServices, type ServiceItem } from "@/lib/api";
import { useAuthGuard } from "@/lib/authGuard";
import { shortDate } from "@/lib/reports";
import { downloadTable, printTableReport } from "@/lib/export";

const PAGE_SIZES = [10, 25, 50, 100];

export default function ServicesPage() {
  const user = useAuthGuard(["barber"]);
  const [items, setItems] = useState<ServiceItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState("all");
  const [size, setSize] = useState(25);
  const [page, setPage] = useState(1);

  useEffect(() => {
    if (!user) return;
    let alive = true;
    void getMyServices()
      .then((rows) => { if (alive) setItems(rows); })
      .finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
  }, [user?.id]);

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
    r.employee_code, r.service_type, r.amount.toFixed(2),
    r.status === "approved" ? "معتمدة" : r.status === "rejected" ? "مرفوضة" : "بانتظار الاعتماد",
    r.note || "—",
  ]);

  return (
    <AppShell user={user} title="عملياتي" subtitle="سجل عمليات الحلاقة التي أدخلتها">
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
        <button className="secondary-btn btn-sm" onClick={() => downloadTable("عملياتي.xls", "عمليات الحلاقة", headers, tableRows)}>Excel</button>
        <button className="secondary-btn btn-sm" onClick={() => printTableReport("عمليات الحلاقة", headers, tableRows)}>PDF</button>
      </div>

      <div className="table-card">
        <div className="table-scroll">
          <table className="table">
            <thead><tr>{headers.map((h) => <th key={h}>{h}</th>)}</tr></thead>
            <tbody>
              {!loading && rows.length === 0 && <tr><td colSpan={headers.length}><div className="empty"><ClipboardList size={30} /><div>لا توجد عمليات مطابقة</div></div></td></tr>}
              {loading && <tr><td colSpan={headers.length}><div className="skeleton" style={{ height: 20 }} /></td></tr>}
              {rows.map((row) => (
                <tr key={row.id} className={row.status === "rejected" ? "row-rejected" : row.status === "pending" ? "row-pending" : ""}>
                  <td><strong>{row.service_number}</strong></td>
                  <td>{shortDate(row.submitted_at)}</td>
                  <td>{row.employee_name_snapshot || <span style={{ color: "var(--muted)" }}>{row.needs_review ? "موظف جديد" : "—"}</span>}</td>
                  <td>{row.employee_code}</td>
                  <td>{row.service_type}</td>
                  <td><strong>{row.amount.toFixed(2)}</strong></td>
                  <td><StatusBadge status={row.status} /></td>
                  <td>{row.note || row.decided_note || "—"}</td>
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
    </AppShell>
  );
}
