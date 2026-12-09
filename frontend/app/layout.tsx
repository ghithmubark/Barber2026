import type { Metadata } from "next";
import { Cairo } from "next/font/google";
import "./globals.css";
import ThemeApplier from "@/components/ThemeApplier";
import NativeUpdater from "@/components/NativeUpdater";

const cairo = Cairo({
  subsets: ["arabic", "latin"],
  display: "swap",
  variable: "--font-cairo",
});

export const metadata: Metadata = {
  title: "نظام صالون الحلاقة",
  description: "إدارة الحلاقين، عمليات الحلاقة، واعتماد المدير والتقارير",
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="ar" dir="rtl" className={cairo.variable}>
      <body>
        <ThemeApplier />
        <NativeUpdater />
        {children}
      </body>
    </html>
  );
}
