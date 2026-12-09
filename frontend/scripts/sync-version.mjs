import { readFileSync, writeFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const frontendDir = join(dirname(fileURLToPath(import.meta.url)), "..");
const repoRoot = join(frontendDir, "..");
const version = readFileSync(join(repoRoot, "VERSION.txt"), "utf8").trim();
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
