import type { Metadata } from "next";

import "./globals.css";

export const metadata: Metadata = {
  title: "PinPredict Trading Dashboard",
  description: "Real-time trading UI for sports prediction market operations.",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
