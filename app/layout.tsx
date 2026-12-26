import type { Metadata } from "next";
import "../public/fonts/fustat/font.css";
import "./globals.css";

export const metadata: Metadata = {
  title: "Browser Agent",
  description: "Run browser tasks, review steps, and export results.",
  icons: { icon: "/icon.svg" },
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
