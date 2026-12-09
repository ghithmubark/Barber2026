"use client";

import { nativeOpenFile, nativePrint } from "@/lib/nativeBridge";

/** تصدير التقارير إلى Excel (SpreadsheetML) وPDF/طباعة — بنفس آلية تطبيق الرحلات. */

export interface ReportSection {
  title: string;
  meta?: string[];
  headers: string[];
  rows: Array<Array<string | number>>;
}

export function esc(value: unknown): string {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export function toneOf(value: unknown): "good" | "bad" | "warn" | "info" {
  const text = String(value ?? "");
  if (/مرفوض|غير موجود|ناقص|خطأ|مرفوضة/.test(text)) return "bad";
  if (/بانتظار|للمراجعة|قيد|يحتاج/.test(text)) return "warn";
  if (/معتمد|مكتمل|مطابق|تم/.test(text)) return "good";
  return "info";
}

function styleFor(value: unknown): string {
  const tone = toneOf(value);
  return tone === "bad" ? "bad" : tone === "warn" ? "warn" : tone === "good" ? "good" : "";
}

function toBase64(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

async function downloadContent(filename: string, content: string, mime: string): Promise<void> {
  const withBom = "\uFEFF" + content;
  // على Android يُسلَّم الملف للتطبيقات الأصلية (مشاركة/فتح) بدل الاعتماد على متصفح.
  if (await nativeOpenFile(filename, mime, toBase64(withBom))) return;
  const blob = new Blob([withBom], { type: `${mime};charset=utf-8` });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

function xlsCell(value: unknown, style = ""): string {
  const numeric = typeof value === "number" && Number.isFinite(value);
  const attr = style ? ` class="${style}"` : "";
  return numeric
    ? `<Cell${attr}><Data ss:Type="Number">${value}</Data></Cell>`
    : `<Cell${attr}><Data ss:Type="String">${esc(value)}</Data></Cell>`;
}

export function downloadSectionsXls(
  filename: string,
  sheetName: string,
  title: string,
  meta: string[],
  sections: ReportSection[],
): void {
  const styles = [
    '<Style ss:ID="hdr"><Font ss:Bold="1" ss:Color="#FFFFFF"/><Interior ss:Color="#1769E0" ss:Pattern="Solid"/><Alignment ss:Horizontal="Center"/></Style>',
    '<Style ss:ID="title"><Font ss:Bold="1" ss:Size="14" ss:Color="#17202B"/></Style>',
    '<Style ss:ID="meta"><Font ss:Color="#6D7A8A"/></Style>',
    '<Style ss:ID="good"><Interior ss:Color="#E7F7F0" ss:Pattern="Solid"/></Style>',
    '<Style ss:ID="bad"><Interior ss:Color="#FDE9EC" ss:Pattern="Solid"/></Style>',
    '<Style ss:ID="warn"><Interior ss:Color="#FFF6E0" ss:Pattern="Solid"/></Style>',
  ].join("");
  let body = `<Row><Cell ss:StyleID="title"><Data ss:Type="String">${esc(title)}</Data></Cell></Row>`;
  for (const line of meta || []) {
    body += `<Row><Cell ss:StyleID="meta"><Data ss:Type="String">${esc(line)}</Data></Cell></Row>`;
  }
  body += "<Row></Row>";
  for (const section of sections) {
    body += `<Row><Cell ss:StyleID="title"><Data ss:Type="String">${esc(section.title)}</Data></Cell></Row>`;
    for (const line of section.meta || []) {
      body += `<Row><Cell ss:StyleID="meta"><Data ss:Type="String">${esc(line)}</Data></Cell></Row>`;
    }
    if (section.headers.length) {
      body += `<Row>${section.headers.map((h) => xlsCell(h, "hdr")).join("")}</Row>`;
    }
    for (const row of section.rows) {
      body += `<Row>${row.map((cell) => xlsCell(cell, styleFor(cell))).join("")}</Row>`;
    }
    body += "<Row></Row>";
  }
  const xml =
    '<?xml version="1.0" encoding="UTF-8"?>\n' +
    '<?mso-application progid="Excel.Sheet"?>\n' +
    '<Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet" ' +
    'xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet">' +
    `<Styles>${styles}</Styles>` +
    `<Worksheet ss:Name="${esc(sheetName).slice(0, 30)}"><Table>${body}</Table></Worksheet>` +
    "</Workbook>";
  void downloadContent(filename, xml, "application/vnd.ms-excel");
}

const PRINT_CSS = `
@page{size:A4 landscape;margin:6mm}
*{box-sizing:border-box}
body{font-family:"Cairo","Tahoma",sans-serif;color:#17202b;margin:0;font-size:11px}
h1{font-size:18px;margin:0 0 6px;text-align:center}
.meta{color:#5d6978;margin:2px 0}
h2{font-size:13px;margin:14px 0 5px;padding:5px 8px;background:#eaf2ff;border-inline-start:4px solid #1769e0}
table{width:100%;border-collapse:collapse;margin-bottom:10px}
th{background:#1769e0;color:#fff;padding:5px;font-size:10px;border:1px solid #cbd5e1}
td{padding:4px 5px;border:1px solid #dde4ec;font-size:10px}
tr:nth-child(even) td{background:#f8fafc}
tr{page-break-inside:avoid}
thead{display:table-header-group}
.good{background:#e7f7f0!important}.bad{background:#fde9ec!important}.warn{background:#fff6e0!important}
.foot{margin-top:12px;color:#6d7a8a;font-size:9px;text-align:center}
`;

function printHtml(html: string): void {
  const frame = document.createElement("iframe");
  frame.style.position = "fixed";
  frame.style.right = "-9999px";
  frame.style.width = "0";
  frame.style.height = "0";
  document.body.appendChild(frame);
  const doc = frame.contentWindow?.document;
  if (!doc) { document.body.removeChild(frame); return; }
  doc.open();
  doc.write(html);
  doc.close();
  const run = () => {
    frame.contentWindow?.focus();
    frame.contentWindow?.print();
    setTimeout(() => document.body.removeChild(frame), 1500);
  };
  if (doc.readyState === "complete") setTimeout(run, 250);
  else frame.onload = () => setTimeout(run, 250);
}

export async function printReportSections(
  title: string,
  meta: string[],
  sections: ReportSection[],
): Promise<void> {
  let content = `<!doctype html><html dir="rtl" lang="ar"><head><meta charset="utf-8"><title>${esc(title)}</title><style>${PRINT_CSS}</style></head><body>`;
  content += `<h1>${esc(title)}</h1>`;
  for (const line of meta || []) content += `<p class="meta">${esc(line)}</p>`;
  for (const section of sections) {
    content += `<h2>${esc(section.title)}</h2>`;
    if (section.meta?.length) content += `<p class="meta">${section.meta.map(esc).join(" · ")}</p>`;
    if (!section.headers.length) continue;
    content += "<table><thead><tr>" + section.headers.map((h) => `<th>${esc(h)}</th>`).join("") + "</tr></thead><tbody>";
    for (const row of section.rows) {
      content += "<tr>" + row.map((cell) => `<td class="${styleFor(cell)}">${esc(cell)}</td>`).join("") + "</tr>";
    }
    content += "</tbody></table>";
  }
  content += `<p class="foot">نظام صالون الحلاقة — ${new Date().toLocaleDateString("ar-EG-u-nu-latn")}</p></body></html>`;
  if (await nativePrint(title, content)) return;
  printHtml(content);
}

export function tableAsSections(
  title: string,
  headers: string[],
  rows: Array<Array<string | number>>,
): ReportSection[] {
  return [{ title, headers, rows }];
}

export function downloadTable(
  filename: string,
  title: string,
  headers: string[],
  rows: Array<Array<string | number>>,
  meta: string[] = [],
): void {
  downloadSectionsXls(filename, "التقرير", title, meta, tableAsSections(title, headers, rows));
}

export function printTableReport(
  title: string,
  headers: string[],
  rows: Array<Array<string | number>>,
  meta: string[] = [],
): void {
  void printReportSections(title, meta, tableAsSections(title, headers, rows));
}

export function copyText(text: string): void {
  if (navigator.clipboard?.writeText) void navigator.clipboard.writeText(text);
}
