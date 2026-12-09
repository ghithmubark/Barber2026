"use client";

import { statusLabel } from "@/lib/reports";

export default function StatusBadge({ status }: { status: string }) {
  const key = status === "approved" || status === "rejected" ? status : "pending";
  return <span className={`status status-${key}`}>{statusLabel(status)}</span>;
}
