"use client";

import type { ReportItem, ReportSummary, ReportFilters } from "@/lib/api";
import type { ReportSection } from "@/lib/export";

export function todayIso(): string {
  const now = new Date();
  const local = new Date(now.getTime() - now.getTimezoneOffset() * 60000);
  return local.toISOString().slice(0, 10);
}

export function addDaysIso(iso: string, days: number): string {
  const date = new Date(iso + "T00:00:00");
  date.setDate(date.getDate() + days);
  return date.toISOString().slice(0, 10);
}

export const REPORT_PRESETS: Array<{ key: string; label: string }> = [
  { key: "today", label: "اليوم" },
  { key: "yesterday", label: "أمس" },
  { key: "week", label: "آخر 7 أيام" },
  { key: "month", label: "آخر 30 يوماً" },
  { key: "current_month", label: "هذا الشهر" },
  { key: "all", label: "كل الفترات" },
];

export function presetRange(key: string): { from: string; to: string } {
  const today = todayIso();
  if (key === "today") return { from: today, to: today };
  if (key === "yesterday") {
    const day = addDaysIso(today, -1);
    return { from: day, to: day };
  }
  if (key === "week") return { from: addDaysIso(today, -6), to: today };
  if (key === "month") return { from: addDaysIso(today, -29), to: today };
  if (key === "current_month") return { from: `${today.slice(0, 7)}-01`, to: today };
  return { from: "2000-01-01", to: today };
}

export function shortDate(iso: string | null | undefined): string {
  if (!iso) return "—";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return String(iso).slice(0, 10);
  return date.toLocaleDateString("ar-EG-u-nu-latn", { day: "numeric", month: "numeric", year: "2-digit" });
}

export function statusLabel(status: string): string {
  if (status === "approved") return "معتمدة";
  if (status === "rejected") return "مرفوضة";
  return "بانتظار الاعتماد";
}

export function filterReports(items: ReportItem[], filters: ReportFilters): ReportItem[] {
  const from = filters.from ? filters.from.slice(0, 10) : "";
  const to = filters.to ? filters.to.slice(0, 10) : "";
  return items.filter((item) => {
    const day = (item.submitted_at || "").slice(0, 10);
    if (from && day < from) return false;
    if (to && day > to) return false;
    if (filters.barber_code && item.barber_code !== filters.barber_code) return false;
    if (filters.status && filters.status !== "all" && item.status !== filters.status) return false;
    if (filters.service_type && filters.service_type !== "all" && item.service_type !== filters.service_type) return false;
    if (filters.employee_code) {
      const needle = filters.employee_code.toLowerCase();
      if (!item.employee_code.toLowerCase().includes(needle) && !(item.employee_name || "").toLowerCase().includes(needle)) {
        return false;
      }
    }
    return true;
  });
}

export const REPORT_HEADERS = [
  "رقم العملية", "التاريخ", "الحلاق", "كود الموظف", "اسم الموظف",
  "الإدارة", "نوع الخدمة", "المبلغ", "الحالة", "ملاحظة",
];

export function reportRows(items: ReportItem[]): Array<Array<string | number>> {
  return items.map((item) => [
    item.service_number,
    shortDate(item.submitted_at),
    item.barber_name || item.barber_code,
    item.employee_code,
    item.employee_name || "—",
    item.department || "—",
    item.service_type,
    item.amount,
    statusLabel(item.status),
    item.note || item.decided_note || "—",
  ]);
}

export function buildReport(
  title: string,
  items: ReportItem[],
  filters: ReportFilters,
  extraMeta: string[] = [],
): ReportSection[] {
  const meta = [
    `الفترة: ${filters.from || "البداية"} إلى ${filters.to || todayIso()}`,
    `عدد العمليات: ${items.length}`,
    `الإجمالي: ${items.reduce((sum, item) => sum + Number(item.amount || 0), 0).toFixed(2)}`,
    ...extraMeta,
  ];
  const sections: ReportSection[] = [
    { title: "ملخص الفترة", meta, headers: [], rows: [] },
  ];

  const byBarber = new Map<string, ReportItem[]>();
  const byDay = new Map<string, ReportItem[]>();
  for (const item of items) {
    const barber = item.barber_name || item.barber_code;
    byBarber.set(barber, [...(byBarber.get(barber) || []), item]);
    const day = shortDate(item.submitted_at);
    byDay.set(day, [...(byDay.get(day) || []), item]);
  }

  sections.push({
    title: "العمليات حسب الحلاق",
    headers: ["الحلاق", "عدد العمليات", "الإجمالي", "معتمدة", "بانتظار"],
    rows: Array.from(byBarber.entries()).map(([name, list]) => [
      name,
      list.length,
      list.reduce((sum, item) => sum + Number(item.amount || 0), 0).toFixed(2),
      list.filter((item) => item.status === "approved").length,
      list.filter((item) => item.status === "pending").length,
    ]),
  });
  sections.push({
    title: "العمليات حسب اليوم",
    headers: ["التاريخ", "عدد العمليات", "الإجمالي"],
    rows: Array.from(byDay.entries()).map(([day, list]) => [
      day,
      list.length,
      list.reduce((sum, item) => sum + Number(item.amount || 0), 0).toFixed(2),
    ]),
  });
  sections.push({ title: "تفاصيل العمليات", headers: REPORT_HEADERS, rows: reportRows(items) });
  return sections;
}

export function summarySections(summary: ReportSummary): ReportSection[] {
  return [
    {
      title: "ملخص عام",
      headers: ["البند", "القيمة"],
      rows: [
        ["إجمالي العمليات", summary.total_count],
        ["عمليات معتمدة", summary.approved_count],
        ["بانتظار الاعتماد", summary.pending_count],
        ["مرفوضة", summary.rejected_count],
        ["إجمالي المبالغ", summary.total_amount.toFixed(2)],
        ["المبالغ المعتمدة", summary.approved_amount.toFixed(2)],
        ["مبالغ بانتظار", summary.pending_amount.toFixed(2)],
        ["عدد الموظفين الفريد", summary.unique_employees],
      ],
    },
    {
      title: "حسب الحلاق",
      headers: ["كود الحلاق", "الاسم", "العمليات", "الإجمالي", "معتمدة"],
      rows: summary.by_barber.map((row) => [
        row.barber_code, row.barber_name, row.count, row.amount.toFixed(2), row.approved,
      ]),
    },
    {
      title: "حسب نوع الخدمة",
      headers: ["نوع الخدمة", "العمليات", "الإجمالي"],
      rows: summary.by_type.map((row) => [row.service_type, row.count, row.amount.toFixed(2)]),
    },
    {
      title: "حسب الحالة",
      headers: ["الحالة", "العمليات", "الإجمالي"],
      rows: summary.by_status.map((row) => [statusLabel(row.status), row.count, row.amount.toFixed(2)]),
    },
  ];
}

export function chartSeries(rows: Array<{ day: string; count: number; amount: number }>) {
  return rows.map((row) => ({ label: shortDate(row.day), value: Number(row.amount || 0), count: row.count }));
}
