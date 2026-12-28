import type { Metadata } from "next";
import { IBM_Plex_Mono, IBM_Plex_Sans_KR } from "next/font/google";
import "./globals.css";
import CopilotProvider from "@/components/copilot/CopilotProvider";
import { I18nProvider } from "@/lib/i18n";

// self-hosted at build time (no request to Google at run time; CSP font-src 'self' holds)
const plexSans = IBM_Plex_Sans_KR({ weight: ["400", "500", "600", "700"], subsets: ["latin"], display: "swap", preload: false, variable: "--font-plex-sans" });
const plexMono = IBM_Plex_Mono({ weight: ["400", "500", "600"], subsets: ["latin"], display: "swap", variable: "--font-plex-mono" });

export const metadata: Metadata = {
  title: "AX-CAD",
  description: "AX-CAD DXF viewer",
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="ko" suppressHydrationWarning className={`${plexSans.variable} ${plexMono.variable}`}>
      <body className="antialiased">
        <I18nProvider>
          <CopilotProvider>{children}</CopilotProvider>
        </I18nProvider>
      </body>
    </html>
  );
}
