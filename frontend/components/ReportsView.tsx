"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { CheckCircle2, Download, FileSpreadsheet, Printer, RefreshCw } from "lucide-react";
import {
  getNewEmployees, getPendingServices, getReportAll, getReportBarbers, getReportSummary,
  reviewEmployeeRequest, reviewService, reviewServicesBatch,
  type EmployeeRequest, type ReportFilters, type ReportItem, type ReportSummary,
  type ServiceItem,
} from "@/lib/api";
import { copyText, downloadSectionsXls, printReportSections } from "@/lib/export";
import {
  buildReport, filterReports, presetRange, REPORT_HEADERS, REPORT_PRESETS,
  reportRows, shortDate, statusLabel, summarySections, todayIso,
} from "@/lib/reports";
import StatusBadge from "@/components/StatusBadge";

type Tab = "overview" | "operations" | "barbers" | "amounts" | "pending";

const TABS: Array<{ key: Tab; label: string }> = [
  { key: "overview", label: "نظرة سريعة" },
  { key: "operations", label: "تفاصيل العمليات" },
  { key: "barbers", label: "حسب الحلاق" },
  { key: "amounts", label: "المبالغ اليومية" },
  { key: "pending", label: "بانتظار الاعتماد" },
];

const EMPTY_SUMMARY: ReportSummary = {
  total_count: 0, approved_count: 0, pending_count: 0, rejected_count: 0,
  total_amount: 0, approved_amount: 0, pending_amount: 0, unique_employees: 0,
  by_status: [], by_barber: [], by_type: [], by_day: [],
};

export default function ReportsView({ initialTab = "overview" }: { initialTab?: Tab }) {
  const [tab, setTab] = useState<Tab>(initialTab);
  const [items, setItems] = useState<ReportItem[]>([]);
  const [summary, setSummary] = useState<ReportSummary>(EMPTY_SUMMARY);
  const [barbers, setBarbers] = useState<Array<{ barber_code: string; barber_name: string }>>([]);
  const [pending, setPending] = useState<ServiceItem[]>([]);
  const [requests, setRequests] = useState<EmployeeRequest[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [page, setPage] = useState(1);
  const [filters, setFilters] = useState<ReportFilters>(() => presetRange("week"));
  const [preset, setPreset] = useState("week");
  const [notice, setNotice] = useState("");
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const [smsNotify, setSmsNotify] = useState(true);
  const [batchBusy, setBatchBusy] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const [all, sum, bs, pend, reqs] = await Promise.allSettled([
        getReportAll({}), getReportSummary({}), getReportBarbers(),
        getPendingServices(), getNewEmployees(),
      ]);
      if (all.status === "fulfilled") setItems(all.value);
      if (sum.status === "fulfilled") setSummary(sum.value);
      if (bs.status === "fulfilled") setBarbers(bs.value);
      if (pend.status === "fulfilled") setPending(pend.value);
      if (reqs.status === "fulfilled") setRequests(reqs.value);
      if (all.status === "rejected" || sum.status === "rejected") {
        setError("تعذّر تحميل التقارير. تحقق من الاتصال بالخادم.");
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  const filtered = useMemo(() => filterReports(items, filters), [items, filters]);
  const pageSize = 25;
  const pageCount = Math.max(1, Math.ceil(filtered.length / pageSize));
  const currentPage = Math.min(page, pageCount);
  const pageRows = filtered.slice((currentPage - 1) * pageSize, currentPage * pageSize);

  const applyPreset = (key: string) => {
    setPreset(key);
    setFilters(presetRange(key));
    setPage(1);
  };

  const patch = (values: Partial<ReportFilters>) => {
    setFilters((prev) => ({ ...prev, ...values }));
    setPreset("");
    setPage(1);
  };

  const meta = [
    `الفترة: ${filters.from || "البداية"} إلى ${filters.to || todayIso()}`,
    `عدد العمليات: ${filtered.length}`,
    `الإجمالي: ${filtered.reduce((s, r) => s + Number(r.amount || 0), 0).toFixed(2)}`,
  ];

  const exportDetails = () => {
    const sections = buildReport("تقرير عمليات الحلاقة", filtered, filters);
    downloadSectionsXls(
      `تقرير-العمليات-${filters.from}_${filters.to}.xls`,
      "العمليات", "تقرير عمليات الحلاقة", meta, sections,
    );
  };
  const printDetails = () => {
    printReportSections("تقرير عمليات الحلاقة", meta, buildReport("تقرير عمليات الحلاقة", filtered, filters));
  };
  const exportSummary = () => {
    downloadSectionsXls(
      `ملخص-الصالون-${filters.from}_${filters.to}.xls`,
      "الملخص", "ملخص عمليات الصالون", meta, summarySections(summary),
    );
  };
  const printSummary = () => {
    printReportSections("ملخص عمليات الصالون", meta, summarySections(summary));
  };

  const review = async (id: number, status: "approved" | "rejected") => {
    try {
      await reviewService(id, status, undefined, smsNotify);
      setNotice(`تم ${status === "approved" ? "اعتماد" : "رفض"} العملية بنجاح.`);
      await load();
    } catch (err) {
      setNotice(err instanceof Error ? err.message : "تعذّر تنفيذ العملية.");
    }
  };
  const batchReview = async (status: "approved" | "rejected") => {
    if (selected.size === 0) return;
    setBatchBusy(true);
    try {
      const result = await reviewServicesBatch(Array.from(selected), status, smsNotify);
      const ok = result.results.filter((r) => r.ok).length;
      const failed = result.results.length - ok;
      setNotice(
        `تم ${status === "approved" ? "اعتماد" : "رفض"} ${ok} عملية` +
        (failed ? `، وفشلت ${failed}` : "") +
        (status === "approved" && smsNotify ? " — أُرسلت رسائل SMS بالموظفين المضبوطين." : "."),
      );
      setSelected(new Set());
      await load();
    } catch (err) {
      setNotice(err instanceof Error ? err.message : "تعذّر تنفيذ العملية.");
    } finally {
      setBatchBusy(false);
    }
  };

  const reviewRequest = async (id: number, status: "approved" | "rejected") => {
    try {
      await reviewEmployeeRequest(id, status);
      setNotice(`تم ${status === "approved" ? "اعتماد" : "رفض"} طلب الموظف.`);
      await load();
    } catch (err) {
      setNotice(err instanceof Error ? err.message : "تعذّر تنفيذ العملية.");
    }
  };

  const filterBar = (
    <div className="card" style={{ marginBottom: 16 }}>
      <div className="preset-row">
        {REPORT_PRESETS.map((p) => (
          <button key={p.key} className={`chip ${preset === p.key ? "active" : ""}`} onClick={() => applyPreset(p.key)}>{p.label}</button>
        ))}
        <span className="section-spacer" />
        <button className="secondary-btn btn-sm" onClick={() => void load()}><RefreshCw size={14} /> تحديث</button>
      </div>
      <div className="filters">
        <input className="input" type="date" lang="ar-EG-u-nu-latn" value={filters.from || ""} onChange={(e) => patch({ from: e.target.value })} />
        <span style={{ color: "var(--muted)" }}>إلى</span>
        <input className="input" type="date" lang="ar-EG-u-nu-latn" value={filters.to || ""} onChange={(e) => patch({ to: e.target.value })} />
        <select className="select" value={filters.barber_code || "all"} onChange={(e) => patch({ barber_code: e.target.value === "all" ? undefined : e.target.value })}>
          <option value="all">كل الحلاقين</option>
          {barbers.map((b) => <option key={b.barber_code} value={b.barber_code}>{b.barber_name}</option>)}
        </select>
        <select className="select" value={filters.status || "all"} onChange={(e) => patch({ status: e.target.value === "all" ? undefined : e.target.value })}>
          <option value="all">كل الحالات</option>
          <option value="approved">معتمدة</option>
          <option value="pending">بانتظار الاعتماد</option>
          <option value="rejected">مرفوضة</option>
        </select>
        <select className="select" value={filters.service_type || "all"} onChange={(e) => patch({ service_type: e.target.value === "all" ? undefined : e.target.value })}>
          <option value="all">كل الخدمات</option>
          {Array.from(new Set(items.map((r) => r.service_type))).map((type) => <option key={type} value={type}>{type}</option>)}
        </select>
        <input className="input" placeholder="كود أو اسم الموظف" value={filters.employee_code || ""} onChange={(e) => patch({ employee_code: e.target.value })} />
      </div>
    </div>
  );

  if (loading) {
    return (
      <div>
        <div className="loading-grid">{[0, 1, 2, 3].map((i) => <div key={i} className="skeleton" style={{ height: 90 }} />)}</div>
        <div className="card" style={{ marginTop: 16 }}><div className="skeleton" style={{ height: 300 }} /></div>
      </div>
    );
  }

  return (
    <div>
      {notice && <div className="alert success" onClick={() => setNotice("")}>{notice}</div>}
      {error && <div className="alert danger">{error} <button className="link-btn" onClick={() => void load()}>إعادة المحاولة</button></div>}

      <div className="section-nav" style={{ display: "flex", gap: 6, flexWrap: "wrap", marginBottom: 16 }}>
        {TABS.map((t) => (
          <button key={t.key} className={`chip ${tab === t.key ? "active" : ""}`} onClick={() => setTab(t.key)}>{t.label}</button>
        ))}
      </div>

      {tab === "overview" && (
        <>
          <div className="stats-grid">
            <div className="metric primary"><div className="metric-label">إجمالي العمليات</div><div className="metric-value">{summary.total_count}</div><div className="metric-foot">خلال الفترة المحددة</div></div>
            <div className="metric good"><div className="metric-label">المبالغ المعتمدة</div><div className="metric-value">{summary.approved_amount.toFixed(2)}</div><div className="metric-foot">{summary.approved_count} عملية معتمدة</div></div>
            <div className="metric warn"><div className="metric-label">بانتظار الاعتماد</div><div className="metric-value">{summary.pending_count}</div><div className="metric-foot">{summary.pending_amount.toFixed(2)} مبلغ</div></div>
            <div className="metric"><div className="metric-label">الموظفون</div><div className="metric-value">{summary.unique_employees}</div><div className="metric-foot">عملاء فريدون</div></div>
          </div>

          <div className="section-head">
            <h3 className="section-title">العمليات اليومية</h3>
            <div className="section-spacer" />
            <button className="secondary-btn btn-sm" onClick={exportSummary}><FileSpreadsheet size={14} /> Excel</button>
            <button className="secondary-btn btn-sm" onClick={printSummary}><Printer size={14} /> PDF</button>
          </div>
          <div className="chart-card">
            {summary.by_day.length === 0 ? <div className="empty">لا توجد بيانات</div> : (
              <div className="bars">
                {summary.by_day.slice(-30).map((day) => {
                  const max = Math.max(...summary.by_day.map((d) => d.amount), 1);
                  return (
                    <div key={day.day} className="bar-col" title={`${shortDate(day.day)}: ${day.amount.toFixed(2)}`}>
                      <div className="bar-value">{day.count}</div>
                      <div className="bar" style={{ height: `${Math.max(4, (day.amount / max) * 120)}px` }} />
                      <div className="bar-label">{shortDate(day.day)}</div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          <div className="section" style={{ marginTop: 18 }}>
            <div className="section-head"><h3 className="section-title">الأداء حسب الحلاق</h3></div>
            <div className="card">
              {summary.by_barber.length === 0 ? <div className="empty">لا توجد بيانات</div> : summary.by_barber.map((row) => {
                const max = Math.max(...summary.by_barber.map((b) => b.count), 1);
                return (
                  <div key={row.barber_code} className="rank-row">
                    <div className="rank-name">{row.barber_name}</div>
                    <div className="rank-bar"><div className="rank-fill" style={{ width: `${(row.count / max) * 100}%` }} /></div>
                    <div className="rank-value">{row.count} · {row.amount.toFixed(2)}</div>
                  </div>
                );
              })}
            </div>
          </div>
        </>
      )}

      {tab === "operations" && (
        <>
          {filterBar}
          <div className="section-head">
            <h3 className="section-title">تفاصيل العمليات ({filtered.length})</h3>
            <div className="section-spacer" />
            <span className="hint" style={{ color: "var(--muted)", fontSize: 11 }}>التصدير يشمل كل النتائج المطابقة</span>
            <button className="secondary-btn btn-sm" onClick={exportDetails}><FileSpreadsheet size={14} /> Excel</button>
            <button className="secondary-btn btn-sm" onClick={printDetails}><Printer size={14} /> PDF</button>
          </div>
          <div className="table-card">
            <div className="table-scroll">
              <table className="table">
                <thead><tr>{REPORT_HEADERS.map((h) => <th key={h}>{h}</th>)}</tr></thead>
                <tbody>
                  {pageRows.length === 0 && <tr><td colSpan={REPORT_HEADERS.length}><div className="empty">لا توجد عمليات مطابقة</div></td></tr>}
                  {pageRows.map((row) => (
                    <tr key={row.id} className={row.status === "rejected" ? "row-rejected" : row.status === "pending" ? "row-pending" : ""}>
                      <td><strong>{row.service_number}</strong></td>
                      <td>{shortDate(row.submitted_at)}</td>
                      <td>{row.barber_name}</td>
                      <td>{row.employee_code}</td>
                      <td>{row.employee_name || "—"}</td>
                      <td>{row.department || "—"}</td>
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
              <span>صفحة {currentPage} من {pageCount} · {filtered.length} عملية</span>
              <div className="spacer" />
              <button className="ghost-btn btn-sm" disabled={currentPage <= 1} onClick={() => setPage(currentPage - 1)}>السابق</button>
              <button className="ghost-btn btn-sm" disabled={currentPage >= pageCount} onClick={() => setPage(currentPage + 1)}>التالي</button>
            </div>
          </div>
        </>
      )}

      {tab === "barbers" && (
        <>
          {filterBar}
          <div className="section-head">
            <h3 className="section-title">ملخص الحلاقين</h3>
            <div className="section-spacer" />
            <button className="secondary-btn btn-sm" onClick={() => {
              const headers = ["كود الحلاق", "الاسم", "عدد العمليات", "الإجمالي", "معتمدة", "بانتظار"];
              const rows = filtered.reduce<Record<string, number[]>>((acc, row) => {
                const key = row.barber_code;
                acc[key] = acc[key] || [0, 0, 0, 0];
                acc[key][0] += 1;
                acc[key][1] += Number(row.amount || 0);
                if (row.status === "approved") acc[key][2] += 1;
                if (row.status === "pending") acc[key][3] += 1;
                return acc;
              }, {});
              const tableRows = Object.entries(rows).map(([code, values]) => {
                const name = filtered.find((r) => r.barber_code === code)?.barber_name || code;
                return [code, name, values[0], values[1].toFixed(2), values[2], values[3]];
              });
              downloadSectionsXls("تقرير-الحلاقين.xls", "الحلاقون", "تقرير الحلاقين", meta,
                [{ title: "الحلاقون", headers, rows: tableRows }]);
            }}><FileSpreadsheet size={14} /> Excel</button>
            <button className="secondary-btn btn-sm" onClick={() => printReportSections("تقرير الحلاقين", meta, buildReport("تقرير الحلاقين", filtered, filters))}><Printer size={14} /> PDF</button>
          </div>
          <div className="table-card">
            <div className="table-scroll">
              <table className="table">
                <thead><tr><th>الحلاق</th><th>الكود</th><th>العمليات</th><th>معتمدة</th><th>بانتظار</th><th>الإجمالي</th></tr></thead>
                <tbody>
                  {summary.by_barber.filter((b) => !filters.barber_code || b.barber_code === filters.barber_code).map((row) => (
                    <tr key={row.barber_code}>
                      <td><strong>{row.barber_name}</strong></td><td>{row.barber_code}</td>
                      <td>{row.count}</td><td>{row.approved}</td><td>{row.count - row.approved}</td>
                      <td>{row.amount.toFixed(2)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}

      {tab === "amounts" && (
        <>
          {filterBar}
          <div className="section-head">
            <h3 className="section-title">المبالغ اليومية ({filtered.length} عملية)</h3>
            <div className="section-spacer" />
            <button className="secondary-btn btn-sm" onClick={() => {
              const headers = ["التاريخ", "عدد العمليات", "الإجمالي", "معتمد", "بانتظار"];
              const groups = new Map<string, ReportItem[]>();
              filtered.forEach((r) => {
                const day = shortDate(r.submitted_at);
                groups.set(day, [...(groups.get(day) || []), r]);
              });
              const rows = Array.from(groups.entries()).map(([day, list]) => [
                day, list.length,
                list.reduce((s, r) => s + Number(r.amount || 0), 0).toFixed(2),
                list.filter((r) => r.status === "approved").reduce((s, r) => s + Number(r.amount || 0), 0).toFixed(2),
                list.filter((r) => r.status === "pending").reduce((s, r) => s + Number(r.amount || 0), 0).toFixed(2),
              ]);
              downloadSectionsXls("تقرير-المبالغ.xls", "المبالغ", "تقرير المبالغ اليومية", meta,
                [{ title: "المبالغ اليومية", headers, rows }]);
            }}><Download size={14} /> Excel</button>
          </div>
          <div className="chart-card">
            {filtered.length === 0 ? <div className="empty">لا توجد بيانات</div> : (() => {
              const groups = new Map<string, { count: number; amount: number }>();
              filtered.forEach((r) => {
                const day = shortDate(r.submitted_at);
                const slot = groups.get(day) || { count: 0, amount: 0 };
                slot.count += 1;
                slot.amount += Number(r.amount || 0);
                groups.set(day, slot);
              });
              const entries = Array.from(groups.entries());
              const max = Math.max(...entries.map(([, v]) => v.amount), 1);
              return (
                <div className="bars">
                  {entries.map(([day, value]) => (
                    <div key={day} className="bar-col" title={`${day}: ${value.amount.toFixed(2)}`}>
                      <div className="bar-value">{value.amount.toFixed(0)}</div>
                      <div className="bar" style={{ height: `${Math.max(4, (value.amount / max) * 120)}px` }} />
                      <div className="bar-label">{day}</div>
                    </div>
                  ))}
                </div>
              );
            })()}
          </div>
        </>
      )}

      {tab === "pending" && (
        <>
          <div className="section-head">
            <h3 className="section-title">العمليات بانتظار الاعتماد ({pending.length})</h3>
            <div className="section-spacer" />
            <label style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 12, color: "var(--muted)" }}>
              <input type="checkbox" checked={smsNotify} onChange={(e) => setSmsNotify(e.target.checked)} />
              إرسال SMS للموظفين عند الاعتماد
            </label>
            <button
              className="primary-btn btn-sm" disabled={selected.size === 0 || batchBusy}
              onClick={() => void batchReview("approved")}
            >
              <CheckCircle2 size={14} /> اعتماد المحدد ({selected.size})
            </button>
            <button
              className="danger-btn btn-sm" disabled={selected.size === 0 || batchBusy}
              onClick={() => void batchReview("rejected")}
            >
              رفض المحدد
            </button>
            <button
              className="ghost-btn btn-sm" disabled={pending.length === 0 || batchBusy}
              onClick={() => setSelected(new Set(pending.map((p) => p.id)))}
            >
              تحديد الكل
            </button>
          </div>
          <div className="table-card" style={{ marginBottom: 20 }}>
            <div className="table-scroll">
              <table className="table">
                <thead><tr><th></th><th>رقم العملية</th><th>الحلاق</th><th>كود الموظف</th><th>المبلغ</th><th>التاريخ</th><th>إجراء</th></tr></thead>
                <tbody>
                  {pending.length === 0 && <tr><td colSpan={7}><div className="empty">لا توجد عمليات بانتظار</div></td></tr>}
                  {pending.map((row) => (
                    <tr key={row.id}>
                      <td>
                        <input
                          type="checkbox" checked={selected.has(row.id)}
                          onChange={(e) => setSelected((prev) => {
                            const next = new Set(prev);
                            if (e.target.checked) next.add(row.id); else next.delete(row.id);
                            return next;
                          })}
                        />
                      </td>
                      <td><strong>{row.service_number}</strong></td>
                      <td>{row.barber_name_snapshot}</td>
                      <td>{row.employee_code}{row.needs_review && <span className="status status-pending" style={{ marginInlineStart: 6 }}>موظف جديد</span>}</td>
                      <td>{row.amount.toFixed(2)}</td>
                      <td>{shortDate(row.submitted_at)}</td>
                      <td>
                        <div className="table-actions">
                          <button className="primary-btn btn-sm" onClick={() => void review(row.id, "approved")}>اعتماد</button>
                          <button className="danger-btn btn-sm" onClick={() => void review(row.id, "rejected")}>رفض</button>
                          <button className="ghost-btn btn-sm" onClick={() => void copyText(`${row.service_number} — ${row.employee_code} — ${row.amount}`)}>نسخ</button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          <div className="section-head"><h3 className="section-title">طلبات الموظفين الجدد ({requests.length})</h3></div>
          <div className="table-card">
            <div className="table-scroll">
              <table className="table">
                <thead><tr><th>الكود</th><th>الاسم</th><th>الإدارة</th><th>الشركة</th><th>إجراء</th></tr></thead>
                <tbody>
                  {requests.length === 0 && <tr><td colSpan={5}><div className="empty">لا توجد طلبات جديدة</div></td></tr>}
                  {requests.map((row) => (
                    <tr key={row.id}>
                      <td>{row.employee_code}</td><td>{row.name}</td>
                      <td>{row.department || "—"}</td><td>{row.company || "—"}</td>
                      <td>
                        <div className="table-actions">
                          <button className="primary-btn btn-sm" onClick={() => void reviewRequest(row.id, "approved")}>إضافة واعتماد</button>
                          <button className="danger-btn btn-sm" onClick={() => void reviewRequest(row.id, "rejected")}>رفض</button>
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
    </div>
  );
}
