import type { Metadata, Viewport } from "next";
import "./globals.css";
import "./fonts.css";
import { fontVariables } from "./fonts";
import { AppShell } from "@/components/layout/app-shell";
import { Providers } from "@/components/layout/providers";
import { DemoBanner } from "@/components/demo-banner";
import { ChunkErrorRecovery } from "@/components/chunk-error-recovery";

export const metadata: Metadata = {
  title: "SimpleScheduleAI",
  description: "ICU Nurse Scheduling for Critical Access Hospitals",
  manifest: "/manifest.webmanifest",
};

// Next 16: themeColor / viewport live in the `viewport` export, not `metadata`
// (putting themeColor in metadata warns at build). theme_color also lives in
// the webmanifest; both are kept in sync at #2D5A4A (forest green).
export const viewport: Viewport = {
  themeColor: "#2D5A4A",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en">
      <body className={`${fontVariables} font-sans antialiased`}>
        <Providers>
          <ChunkErrorRecovery />
          <DemoBanner />
          <AppShell>{children}</AppShell>
        </Providers>
      </body>
    </html>
  );
}
