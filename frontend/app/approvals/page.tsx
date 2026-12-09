"use client";

import AppShell from "@/components/AppShell";
import ReportsView from "@/components/ReportsView";
import { useAuthGuard } from "@/lib/authGuard";

export default function ApprovalsPage() {
  const user = useAuthGuard(["supervisor", "admin"]);
  return (
    <AppShell user={user} title="اعتماد العمليات" subtitle="مراجعة عمليات الحلاقة وطلبات الموظفين الجدد">
      <ReportsView initialTab="pending" />
    </AppShell>
  );
}
