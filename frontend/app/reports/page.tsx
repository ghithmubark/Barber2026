"use client";

import AppShell from "@/components/AppShell";
import ReportsView from "@/components/ReportsView";
import { useAuthGuard } from "@/lib/authGuard";

export default function ReportsPage() {
  const user = useAuthGuard(["supervisor", "admin", "viewer"]);
  return (
    <AppShell user={user} title="التقارير" subtitle="نفس آلية تقارير رحلات السائقين — مع تصدير Excel وPDF">
      <ReportsView />
    </AppShell>
  );
}
