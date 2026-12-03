import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "ClaimCheck · GenLayer AI Fact-Checker",
  description:
    "Decentralized AI fact-checking powered by GenLayer validator consensus on Bradbury Testnet.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
