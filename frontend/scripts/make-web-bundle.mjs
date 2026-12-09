/**
 * يبني حزمة تحديث الويب (OTA) التي يحمّلها تطبيق الجوال تلقائياً.
 *
 *   npm run bundle
 *
 * المخرجات (داخل backend/updates):
 *   web-<version>.zip   حزمة مشفّرة AES-128-CBC + توقيع RSA
 *   latest.json         البيان: البصمة الموقّعة + sessionKey
 *
 * التشفير يتبع ما تتحقق منه إضافة CapacitorUpdater:
 *   - الحزمة ملف ZIP عادي مشفّر بـ AES/CBC/PKCS7 بمفتاح 16 بايت و IV 16 بايت.
 *   - sessionKey = base64(iv) + ":" + base64(RSA_PKCS1(AES key)).
 *   - checksum   = base64(RSA_PKCS1(SHA-256(ملف ZIP قبل التشفير))).
 * المفتاح العام فقط داخل التطبيق (ota-public.pem)؛ الخاص يبقى خارج Git.
 */
import { createHash, createCipheriv, privateEncrypt, constants, randomBytes, createPublicKey } from "node:crypto";
import { readFileSync, readdirSync, statSync, writeFileSync, mkdirSync, existsSync, rmSync } from "node:fs";
import { join, dirname, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { deflateRawSync } from "node:zlib";

const frontendDir = join(dirname(fileURLToPath(import.meta.url)), "..");
const repoRoot = join(frontendDir, "..");
const distDir = join(frontendDir, "dist");
const updatesDir = join(repoRoot, "backend", "updates");
const publicKeyPath = join(frontendDir, "ota-public.pem");
const privateKeyPath = join(frontendDir, "ota", "ota-private.pem");
const KEEP_VERSIONS = 3;

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[i] = c >>> 0;
  }
  return table;
})();

function crc32(buffer) {
  let crc = 0xffffffff;
  for (let i = 0; i < buffer.length; i++) crc = CRC_TABLE[(crc ^ buffer[i]) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

function walk(dir, files = []) {
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    const info = statSync(full);
    if (info.isDirectory()) walk(full, files);
    else files.push({ full, rel: relative(distDir, full).split(sep).join("/") });
  }
  return files;
}

const DOS_TIME = 0;
const DOS_DATE = 33; // 1980-01-01 ثابت ليكون الناتج قابلاً للتكرار

function buildZip(entries) {
  const localParts = [];
  const centralParts = [];
  let offset = 0;
  for (const entry of entries) {
    const nameBuf = Buffer.from(entry.rel, "utf8");
    const raw = readFileSync(entry.full);
    const compressed = deflateRawSync(raw, { level: 9 });
    const crc = crc32(raw);

    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x0800, 6);
    local.writeUInt16LE(8, 8);
    local.writeUInt16LE(DOS_TIME, 10);
    local.writeUInt16LE(DOS_DATE, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(compressed.length, 18);
    local.writeUInt32LE(raw.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    local.writeUInt16LE(0, 28);
    localParts.push(local, nameBuf, compressed);

    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0x0800, 8);
    central.writeUInt16LE(8, 10);
    central.writeUInt16LE(DOS_TIME, 12);
    central.writeUInt16LE(DOS_DATE, 14);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(compressed.length, 20);
    central.writeUInt32LE(raw.length, 24);
    central.writeUInt16LE(nameBuf.length, 28);
    central.writeUInt16LE(0, 30);
    central.writeUInt16LE(0, 32);
    central.writeUInt16LE(0, 34);
    central.writeUInt16LE(0, 36);
    central.writeUInt32LE(0x81a40000 >>> 0, 38);
    central.writeUInt32LE(offset, 42);
    centralParts.push(central, nameBuf);

    offset += local.length + nameBuf.length + compressed.length;
  }

  const centralBuf = Buffer.concat(centralParts);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(0, 4);
  end.writeUInt16LE(0, 6);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(centralBuf.length, 12);
  end.writeUInt32LE(offset, 16);
  end.writeUInt16LE(0, 20);
  return Buffer.concat([...localParts, centralBuf, end]);
}

const versionFile = join(repoRoot, "VERSION.txt");
if (!existsSync(versionFile)) {
  console.error("❌ لم يُعثر على VERSION.txt في جذر المشروع");
  process.exit(1);
}
const version = readFileSync(versionFile, "utf8").trim();
if (!/^\d+\.\d+\.\d+$/.test(version)) {
  console.error(`❌ رقم نسخة غير صالح في VERSION.txt: "${version}"`);
  process.exit(1);
}
if (!existsSync(join(distDir, "index.html"))) {
  console.error("❌ مجلد dist غير موجود أو ناقص — شغّل `npm run build` أولاً.");
  process.exit(1);
}
if (!existsSync(publicKeyPath)) {
  console.error("❌ مفتاح OTA العام مفقود: frontend/ota-public.pem");
  process.exit(1);
}
const publicKeyPem = readFileSync(publicKeyPath, "utf8").trim();
if (!publicKeyPem.startsWith("-----BEGIN RSA PUBLIC KEY-----")) {
  console.error("❌ مفتاح OTA يجب أن يكون RSA عاماً بصيغة PKCS#1 (-----BEGIN RSA PUBLIC KEY-----).");
  process.exit(1);
}
if (!existsSync(privateKeyPath)) {
  console.error("❌ مفتاح OTA الخاص مفقود: frontend/ota/ota-private.pem (لا يُخزَّن في Git).");
  process.exit(1);
}
const privateKeyPem = readFileSync(privateKeyPath, "utf8").trim();
const privatePublicPem = createPublicKey(privateKeyPem).export({ type: "pkcs1", format: "pem" }).toString().trim();
if (privatePublicPem.replace(/\s+/g, "") !== publicKeyPem.replace(/\s+/g, "")) {
  console.error("❌ المفتاح الخاص لا يطابق ota-public.pem — الحزمة ستُرفض على الأجهزة.");
  process.exit(1);
}

const files = walk(distDir).sort((a, b) => (a.rel < b.rel ? -1 : 1));
if (!files.some((f) => f.rel === "index.html")) {
  console.error("❌ يجب أن تحتوي الحزمة index.html في الجذر.");
  process.exit(1);
}

const plainZip = buildZip(files);
const plainChecksum = createHash("sha256").update(plainZip).digest("hex");

const aesKey = randomBytes(16);
const iv = randomBytes(16);
const cipher = createCipheriv("aes-128-cbc", aesKey, iv);
const encryptedZip = Buffer.concat([cipher.update(plainZip), cipher.final()]);

const rsaSign = (data) =>
  privateEncrypt({ key: privateKeyPem, padding: constants.RSA_PKCS1_PADDING }, data).toString("base64");

const signedChecksum = rsaSign(Buffer.from(plainChecksum, "hex"));
const sessionKey = `${iv.toString("base64")}:${rsaSign(aesKey)}`;

const encryptedFile = `web-${version}.zip`;
mkdirSync(updatesDir, { recursive: true });
writeFileSync(join(updatesDir, encryptedFile), encryptedZip);

const manifest = {
  version,
  file: encryptedFile,
  checksum: signedChecksum,
  size: encryptedZip.length,
  sessionKey,
  files: files.length,
  built_at: new Date().toISOString(),
};
writeFileSync(join(updatesDir, "latest.json"), JSON.stringify(manifest, null, 2) + "\n", "utf8");

const versionOf = (name) => (name.match(/^web-(\d+\.\d+\.\d+)/) || [])[1] || "";
const compareVersions = (a, b) => {
  const pa = a.split(".").map(Number);
  const pb = b.split(".").map(Number);
  for (let i = 0; i < 3; i++) if (pa[i] !== pb[i]) return pa[i] - pb[i];
  return 0;
};
const bundles = readdirSync(updatesDir).filter((n) => /^web-.*\.zip$/.test(n));
const keep = new Set([...new Set(bundles.map(versionOf))].sort(compareVersions).reverse().slice(0, KEEP_VERSIONS));
keep.add(version);
for (const name of bundles) {
  if (!keep.has(versionOf(name))) {
    rmSync(join(updatesDir, name), { force: true });
    console.log(`🗑️  حُذفت حزمة قديمة: ${name}`);
  }
}

console.log(`✅ حزمة التحديث المشفّرة: ${encryptedFile}`);
console.log(`   الملفات: ${files.length} · الحجم المشفّر: ${(encryptedZip.length / 1024 / 1024).toFixed(2)} MB`);
console.log(`   SHA-256 (قبل التشفير): ${plainChecksum}`);
console.log(`   البيان: backend/updates/latest.json (version ${version})`);
