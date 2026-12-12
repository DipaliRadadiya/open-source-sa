import { Geist, Geist_Mono } from "next/font/google";
import { getLocale, getMessages } from "next-intl/server";
import { IntlProvider } from "@/components/intl-provider";
import { ThemeProvider } from "@/components/theme-provider";
import { BrandingProvider } from "@/components/branding-provider";
import { BrandingWatcher } from "@/components/branding-watcher";
import { Toaster } from "@/components/ui/sonner";
import { NavigationProgress } from "@/components/sections/navigation-progress";
import { getBranding } from "@/lib/branding/get-branding";
import { DEFAULT_BRANDING } from "@/lib/branding/merge-branding";
import { brandingStamp } from "@/lib/branding/stamp";
import { generatePalette } from "@/lib/theme/generate-palette";
import { buildThemeStyles } from "@/lib/theme/apply-theme";
import "./globals.css";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

export async function generateMetadata() {
  const branding = await getBranding();

  return {
    title: { default: branding.name, template: `%s · ${branding.name}` },
    description: `${branding.name} panel`,
    icons: {
      // PNG fallback: older Safari doesn't show SVG favicons.
      icon:
        branding.favicon === DEFAULT_BRANDING.favicon
          ? [
              { url: branding.favicon, type: "image/svg+xml" },
              { url: "/brand/serveravatar-favicon-32.png", sizes: "32x32", type: "image/png" },
            ]
          : branding.favicon,
    },
  };
}

export default async function RootLayout({ children }) {
  const locale = await getLocale();
  const messages = await getMessages();
  const branding = await getBranding();
  const palette = generatePalette(branding.primary_color);
  if (palette) palette.dark = palette.light;
  const themeStyles = buildThemeStyles(palette);

  return (
    <html lang={locale} suppressHydrationWarning className={`${geistSans.variable} ${geistMono.variable}`}>
      <head>
        {themeStyles && <style dangerouslySetInnerHTML={{ __html: themeStyles }} />}
      </head>
      <body className="antialiased">
        <IntlProvider locale={locale} messages={messages}>
          <ThemeProvider attribute="class" defaultTheme="dark" enableSystem>
            <BrandingProvider branding={branding}>
              {children}
              <BrandingWatcher stamp={brandingStamp(branding)} />
              <NavigationProgress />
              <Toaster />
            </BrandingProvider>
          </ThemeProvider>
        </IntlProvider>
      </body>
    </html>
  );
}
