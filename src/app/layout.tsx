import type { Metadata, Viewport } from "next";
import { Inter_Tight, JetBrains_Mono } from "next/font/google";
import { cookies } from "next/headers";
import "./globals.css";
import StoreProvider from "@/store/StoreProvider";
import { DashboardLayout } from "@/components/layout/DashboardLayout";
import { ThemeProvider } from "@/components/ThemeProvider";
import { THEME_COLOR } from "@/lib/theme-color";

const interTight = Inter_Tight({
  variable: "--font-inter-tight",
  subsets: ["latin"],
});

const jetbrainsMono = JetBrains_Mono({
  variable: "--font-jetbrains-mono",
  subsets: ["latin"],
});

export const viewport: Viewport = {
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: THEME_COLOR.light },
    { media: "(prefers-color-scheme: dark)", color: THEME_COLOR.dark },
  ],
  width: "device-width",
  initialScale: 1,
  // Run under the status bar / home indicator as a home-screen app; every
  // edge-pinned surface pads itself by env(safe-area-inset-*) (globals.css).
  viewportFit: "cover",
  // No maximumScale / userScalable: disabling zoom fails WCAG 1.4.4 and
  // makes 10–11px labels unreadable for anyone who needs to enlarge them.
};

export const metadata: Metadata = {
  title: {
    default: "Lattice",
    template: "Lattice - %s",
  },
  description: "Docker container orchestration management",
  applicationName: "Lattice",
  authors: [{ name: "Lattice" }],
  icons: {
    icon: [
      { url: "/favicon/favicon-96x96.png", sizes: "96x96", type: "image/png" },
      { url: "/favicon/favicon.svg", type: "image/svg+xml" },
    ],
    shortcut: "/favicon/favicon.ico",
  },
  // The manifest and apple-touch-icon links are in <head> below: the manifest
  // needs crossOrigin, which metadata.manifest can't set.
  appleWebApp: {
    capable: true,
    title: "Lattice",
    statusBarStyle: "black-translucent",
  },
  formatDetection: { telephone: false },
};

export default async function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  const cookieStore = await cookies();
  const appearance = cookieStore.get("lattice-appearance")?.value;
  // Default to dark. "system" defaults dark server-side; client ThemeProvider resolves it.
  const isDark = appearance !== "light";
  return (
    <html
      lang="en"
      className={`${interTight.variable} ${jetbrainsMono.variable} antialiased${isDark ? " dark" : ""}`}
      suppressHydrationWarning
    >
      <head>
        {/* Browsers fetch the manifest without cookies unless asked; if the edge
            ever gates this host, /manifest.webmanifest and /icons/ must stay open. */}
        <link rel="manifest" href="/manifest.webmanifest" crossOrigin="use-credentials" />
        <link rel="apple-touch-icon" sizes="180x180" href="/icons/apple-touch-icon.png" />
      </head>
      <body>
        <StoreProvider>
          <ThemeProvider>
            <DashboardLayout>{children}</DashboardLayout>
          </ThemeProvider>
        </StoreProvider>
      </body>
    </html>
  );
}
