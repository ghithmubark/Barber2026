"use client";

import { useEffect, useState } from "react";
import { ArrowLeft, ClipboardList, PlusCircle } from "lucide-react";
import AppShell from "@/components/AppShell";
import StatusBadge from "@/components/StatusBadge";
import { getBarberDashboard, getBarberNotifications, markNoticeRead, type Notice, type ServiceItem } from "@/lib/api";
import { useAuthGuard } from "@/lib/authGuard";
import { routePath } from "@/lib/nav";
import { shortDate } from "@/lib/reports";
import { loadLocalServices, listPendingOps } from "@/lib/offlineStore";

export default function DashboardPage() {
  const user = useAuthGuard(["barber"]);
  const [stats, setStats] = useState<Record<string, number>>({});
  const [recent, setRecent] = useState<ServiceItem[]>([]);
  const [notices, setNotices] = useState<Notice[]>([]);
  const [pendingSync, setPendingSync] = useState(0);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (!user) return;
    let alive = true;
    const load = async () => {
      try {
        const [dash, notes, local, ops] = await Promise.all([
          getBarberDashboard(), getBarberNotifications(),
          loadLocalServices(user.username).catch(() => []),
          listPendingOps(user.username).catch(() => []),
        ]);
        if (alive) {
          const localPending = local.filter((s) => s.id < 0);
          setStats({
            ...dash.stats,
            today_count: (dash.stats.today_count || 0) + localPending.length,
            pending: (dash.stats.pending || 0) + localPending.length,
          });
          setRecent([...localPending, ...(dash.recent || [])].slice(0, 8));
          setNotices(notes.filter((n) => !n.read_at).slice(0, 5));
          setPendingSync(ops.length);
        }
      } finally {
        if (alive) setLoading(false);
      }
    };
    void load();
    return () => { alive = false; };
  }, [user?.id]);

  return (
    <AppShell user={user} title="لوحة الحلاق" subtitle={`مرحباً ${user?.full_name || ""}`}>
      {loading ? (
        <div className="loading-grid">{[0, 1, 2, 3].map((i) => <div key={i} className="skeleton" style={{ height: 90 }} />)}</div>
      ) : (
        <>
          {pendingSync > 0 && (
            <div className="alert warning">
              {pendingSync} عملية محلية بانتظار المزامنة — ستُرسل تلقائياً عند الاتصال، أو من صفحة «عملياتي».
            </div>
          )}
          <div className="stats-grid">
            <div className="metric primary">
              <div className="metric-label">عمليات اليوم</div>
              <div className="metric-value">{stats.today_count || 0}</div>
              <div className="metric-foot">{Number(stats.today_amount || 0).toFixed(2)} مبلغ اليوم</div>
            </div>
            <div className="metric warn">
              <div className="metric-label">بانتظار الاعتماد</div>
              <div className="metric-value">{stats.pending || 0}</div>
              <div className="metric-foot">لدى مدير الصالون</div>
            </div>
            <div className="metric good">
              <div className="metric-label">معتمدة</div>
              <div className="metric-value">{stats.approved || 0}</div>
              <div className="metric-foot">عمليات مكتملة</div>
            </div>
            <div className="metric">
              <div className="metric-label">مرفوضة</div>
              <div className="metric-value">{stats.rejected || 0}</div>
              <div className="metric-foot">تحتاج مراجعة</div>
            </div>
          </div>

          <div className="section">
            <div className="section-head">
              <h3 className="section-title">ابدأ عملية جديدة</h3>
              <div className="section-spacer" />
              <a className="primary-btn" href={routePath("/new")}><PlusCircle size={16} /> إدخال عملية</a>
            </div>
            <div className="card" style={{ display: "flex", alignItems: "center", gap: 14, flexWrap: "wrap" }}>
              <div style={{ flex: 1, minWidth: 220 }}>
                <strong>أدخل كود الموظف والمبلغ</strong>
                <div style={{ color: "var(--muted)", fontSize: 13 }}>
                  تُرسل العملية تلقائياً إلى مدير الصالون لاعتمادها، وتظهر في التقارير بعد الموافقة.
                </div>
              </div>
              <a className="secondary-btn" href={routePath("/services")}>عملياتي <ArrowLeft size={15} /></a>
            </div>
          </div>

          {notices.length > 0 && (
            <div className="section">
              <div className="section-head"><h3 className="section-title">تنبيهات</h3></div>
              <div className="card">
                {notices.map((notice) => (
                  <button
                    key={notice.id}
                    className="alert success"
                    style={{ display: "block", width: "100%", textAlign: "right", border: "1px solid #bfe8d5" }}
                    onClick={async () => {
                      try { await markNoticeRead(notice.id); } catch {}
                      setNotices((prev) => prev.filter((n) => n.id !== notice.id));
                      if (notice.link) window.location.href = routePath(notice.link);
                    }}
                  >
                    <strong>{notice.title}</strong><br />{notice.body}
                  </button>
                ))}
              </div>
            </div>
          )}

          <div className="section">
            <div className="section-head">
              <h3 className="section-title">آخر العمليات</h3>
              <div className="section-spacer" />
              <a className="link-btn" href={routePath("/services")}>عرض الكل <ArrowLeft size={14} /></a>
            </div>
            <div className="table-card">
              <div className="table-scroll">
                <table className="table">
                  <thead><tr><th>رقم العملية</th><th>الموظف</th><th>الخدمة</th><th>المبلغ</th><th>التاريخ</th><th>الحالة</th></tr></thead>
                  <tbody>
                    {recent.length === 0 && <tr><td colSpan={6}><div className="empty"><ClipboardList size={30} /><div>لا توجد عمليات بعد</div></div></td></tr>}
                    {recent.map((row) => (
                      <tr key={row.id}>
                        <td><strong>{row.service_number}</strong></td>
                        <td>{row.employee_name_snapshot || row.employee_code}<small><br />{row.employee_code}</small></td>
                        <td>{row.service_type}</td>
                        <td>{row.amount.toFixed(2)}</td>
                        <td>{shortDate(row.submitted_at)}</td>
                        <td><StatusBadge status={row.status} /></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        </>
      )}
    </AppShell>
  );
}
