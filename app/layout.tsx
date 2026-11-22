import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Browser Agent — Your automation workspace",
  description: "Run browser tasks, inspect each step, and stay in control with explicit approvals.",
  icons: { icon: "/icon.svg" },
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html
      lang="en"
      className="h-full antialiased"
    >
      <body className="min-h-full flex flex-col">{children}</body>
    </html>
  );
}
