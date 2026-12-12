import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";

import { AppShell } from "@/components/app-shell";
import "./globals.css";

export const metadata: Metadata = {
  title: "StockSense AI",
  description: "Expiration-aware inventory optimization for food and CPG teams",
  other: {
    "stocksense-auth": process.env.NEXT_PUBLIC_AUTH_MODE || "cognito",
    "stocksense-env": process.env.NEXT_PUBLIC_APP_ENV || "production",
    "stocksense-demo": process.env.NEXT_PUBLIC_DEMO_MODE === "true" ? "true" : "false"
  },
  icons: {
    icon: "/assets/stocksense-ottogi-logo.svg"
  }
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body>
        <AppShell>{children}</AppShell>
      </body>
    </html>
  );
}
