import type { Metadata } from "next";
import "@fontsource-variable/inter";
import "./globals.css";
import { HOSPITAL } from "@/lib/constants";

export const metadata: Metadata = {
  // Pages may export their own `title`; it renders as "Patients | RF Health".
  title: { default: "RF Health", template: "%s | RF Health" },
  description: `Hospital Management System for ${HOSPITAL.name}, ${HOSPITAL.tagline}.`,
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en-IN">
      <body>{children}</body>
    </html>
  );
}
