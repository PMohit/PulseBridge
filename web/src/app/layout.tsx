import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "PulseBridge | Clinical Intake & FHIR Admin",
  description: "HL7 v2 & FHIR R4 Interoperability Console built with Next.js and Express",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
