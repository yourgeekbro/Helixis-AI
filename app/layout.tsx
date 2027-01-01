import type { Metadata, Viewport } from "next";
import "./globals.css";
import "./portal.css";

export const metadata: Metadata = {
  title: { default: "Helixis AI — Clinical Intelligence", template: "%s · Helixis AI" },
  description: "A verification-first clinical intelligence workspace for clinicians.",
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  themeColor: "#102c3a",
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en">
      <body>
        {children}
      </body>
    </html>
  );
}
