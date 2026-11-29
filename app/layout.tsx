import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "MAKUops",
  description: "Infrastructure monitoring and operations dashboard",
};

export default function RootLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="ja">
      <body>{children}</body>
    </html>
  );
}