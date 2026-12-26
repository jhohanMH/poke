import type { Metadata, Viewport } from "next";
import { OfflineSupport } from "@/components/OfflineSupport";
import "./globals.css";

export const metadata: Metadata = {
  title: "ApexPoker Vision",
  description: "Practica decisiones de póker y revisa tus grabaciones. Todo se procesa en el dispositivo.",
  appleWebApp: { capable: true, title: "ApexPoker", statusBarStyle: "black-translucent" },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  themeColor: "#07130e",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="es" className="h-full antialiased">
      <body className="min-h-dvh font-sans">{children}<OfflineSupport /></body>
    </html>
  );
}
