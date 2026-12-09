import type { CapacitorConfig } from "@capacitor/cli";

const UPDATE_BASE = (process.env.APP_UPDATE_BASE || "http://localhost:8011").replace(/\/+$/, "");

const config: CapacitorConfig = {
  appId: "com.salon.barbersystem",
  appName: "صالون الحلاقة",
  webDir: "dist",
  server: { androidScheme: "https" },
  android: { allowMixedContent: false },
  plugins: {
    CapacitorUpdater: {
      autoUpdate: "off",
      updateUrl: `${UPDATE_BASE}/api/app/updates`,
      periodCheckDelay: 600,
      appReadyTimeout: 20000,
      resetWhenUpdate: true,
      autoDeleteFailed: true,
      autoDeletePrevious: true,
    },
  },
};

export default config;
