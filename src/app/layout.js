import localFont from "next/font/local";
import { headers } from "next/headers";
import "./globals.css";
import { ThemeProvider } from "@/components/theme/theme-provider";
import { ColorThemeProvider, ColorThemeScript } from "@/components/theme/color-theme-provider";
import { TooltipProvider } from "@/components/ui/tooltip";
import { Toaster } from "@/components/ui/sonner";

// Self-hosted (SIL Open Font License): the build and the running app never call Google. Latin subset, one variable file for 300-900.
const nunitoSans = localFont({
  src: "./fonts/NunitoSans-latin-variable.woff2",
  variable: "--font-sans",
  weight: "300 900",
  display: "swap",
});

export const metadata = {
  title: "Ahanex — Unified Healthcare & Campus Platform",
  description: "Ahanex — Unified Healthcare & Campus Platform",
};

export const viewport = {
  width: "device-width",
  initialScale: 1,
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#f5f7fa" },
    { media: "(prefers-color-scheme: dark)", color: "#0f111a" },
  ],
};

export default async function RootLayout({ children }) {
  // Per-request CSP nonce issued by src/proxy.js; the inline theme scripts need it to run.
  const nonce = (await headers()).get("x-nonce") ?? undefined;
  return (
    <html lang="en" suppressHydrationWarning className={`${nunitoSans.variable} h-full antialiased`}>
      <head>
        <ColorThemeScript nonce={nonce} />
      </head>
      <body className="min-h-full flex flex-col overflow-x-hidden" suppressHydrationWarning>
        <ThemeProvider nonce={nonce}>
          <ColorThemeProvider>
            <TooltipProvider>
              {children}
              <Toaster />
            </TooltipProvider>
          </ColorThemeProvider>
        </ThemeProvider>
      </body>
    </html>
  );
}
