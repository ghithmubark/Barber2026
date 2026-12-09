import { readFileSync, writeFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const frontendDir = join(dirname(fileURLToPath(import.meta.url)), "..");
const repoRoot = join(frontendDir, "..");
let version = "";
try {
  version = readFileSync(join(repoRoot, "VERSION.txt"), "utf8").trim();
} catch {
  // بيئات البناء التي تنسخ frontend/ فقط (مثل Docker) قد لا تحتوي VERSION.txt.
  version = (readFileSync(join(frontendDir, "lib", "appVersion.ts"), "utf8").match(/WEB_VERSION = "([^"]+)"/) || [])[1] || "1.0.0";
  console.warn(`VERSION.txt غير موجود — استخدام النسخة الحالية ${version}`);
}
if (!/^\d+\.\d+\.\d+$/.test(version)) {
  console.error(`رقم نسخة غير صالح في VERSION.txt: ${version}`);
  process.exit(1);
}
const content =
  "// ملف مُولَّد تلقائياً من VERSION.txt — لا تُعدّله يدوياً.\n" +
  "// يُعاد توليده عند كل `npm run build` عبر scripts/sync-version.mjs\n" +
  `export const WEB_VERSION = "${version}";\n` +
  `export const WEB_VERSION_LABEL = "V${version}";\n`;
writeFileSync(join(frontendDir, "lib", "appVersion.ts"), content, "utf8");
console.log(`appVersion.ts → ${version}`);
