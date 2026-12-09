import { readdir, mkdir, copyFile } from "node:fs/promises";
import { join, extname } from "node:path";
import { fileURLToPath } from "node:url";

const dist = fileURLToPath(new URL("../dist/", import.meta.url));
const entries = await readdir(dist).catch(() => []);
let copied = 0;
for (const name of entries) {
  if (extname(name) !== ".html" || name === "index.html") continue;
  const folder = join(dist, name.slice(0, -5));
  await mkdir(folder, { recursive: true });
  await copyFile(join(dist, name), join(folder, "index.html"));
  copied += 1;
}
console.log(`serve-export: ${copied} route(s) prepared`);
