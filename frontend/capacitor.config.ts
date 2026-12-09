import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { CapacitorConfig } from "@capacitor/cli";

const UPDATE_BASE = (process.env.APP_UPDATE_BASE || "https://barber2026.onrender.com").replace(/\/+$/, "");
let OTA_PUBLIC_KEY = "";
try {
  OTA_PUBLIC_KEY = readFileSync(join(process.cwd(), "ota-public.pem"), "utf8").trim();
} catch {
  OTA_PUBLIC_KEY = "";
}

const config: CapacitorConfig = {
  appId: "com.salon.barbersystem",
  appName: "صالون الحلاقة",
  webDir: "dist",
  server: { androidScheme: "https" },
  android: { allowMixedContent: false },
  plugins: {
    CapacitorUpdater: {
      autoUpdate: "onLaunch",
      updateUrl: `${UPDATE_BASE}/api/app/updates`,
      ...(OTA_PUBLIC_KEY ? { publicKey: OTA_PUBLIC_KEY } : {}),
      periodCheckDelay: 600,
      statsUrl: "",
      channelUrl: "",
      appReadyTimeout: 20000,
      resetWhenUpdate: true,
      autoDeleteFailed: true,
      autoDeletePrevious: true,
    },
  },
};

export default config;
