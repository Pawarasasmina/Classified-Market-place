import type { Metadata } from "next";
import "./globals.css";
import "./languages.css";
import {cookies} from "next/headers";
import {LanguageProvider} from "@/components/marketplace/language";

export const metadata: Metadata = {
  title: "Classified Marketplace",
  description:
    "A trust-first classified marketplace for property, motors, jobs, electronics, and everyday local discovery.",
};

const colorProfileScript = `
  (function () {
    try {
      var stored = window.localStorage.getItem("smartmarket-color-profile");
      var profile = stored === "light" || stored === "dark" ? stored : "light";
      document.documentElement.dataset.colorProfile = profile;
      document.documentElement.style.colorScheme = profile;
    } catch (error) {
      document.documentElement.dataset.colorProfile = "light";
      document.documentElement.style.colorScheme = "light";
    }
  })();
`;

export default async function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  const setting=(await cookies()).get("market_lang")?.value;
  const locale=setting==="ar"||setting==="ur"||setting==="hi"?setting:"en";
  return (
    <html
      lang={locale} dir={locale==="ar"||locale==="ur"?"rtl":"ltr"}
      className="h-full antialiased"
      data-color-profile="light"
      suppressHydrationWarning
    >
      <head>
        <script
          id="color-profile-script"
          dangerouslySetInnerHTML={{ __html: colorProfileScript }}
        />
      </head>
      <body className="min-h-full flex flex-col" suppressHydrationWarning>
        <LanguageProvider initial={locale}>{children}</LanguageProvider>
      </body>
    </html>
  );
}
