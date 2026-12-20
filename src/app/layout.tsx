import type { Metadata, Viewport } from "next";
import localFont from "next/font/local";
import { Providers } from "@/components/providers";
import { Shell } from "@/components/shell";
import "./globals.css";

// fonts live in the repo (src/fonts), so the build never downloads them
const dmsans = localFont({
  src: [
    { path: "../fonts/dm-sans-latin-400-normal.woff2", weight: "400", style: "normal" },
    { path: "../fonts/dm-sans-latin-500-normal.woff2", weight: "500", style: "normal" },
    { path: "../fonts/dm-sans-latin-700-normal.woff2", weight: "700", style: "normal" },
  ],
  variable: "--font-dmsans",
  display: "swap",
});
const archivo = localFont({ src: "../fonts/archivo-black-latin-400-normal.woff2", weight: "400", variable: "--font-archivo", display: "swap" });
const mono = localFont({ src: "../fonts/jetbrains-mono-latin-wght-normal.woff2", weight: "100 800", variable: "--font-jbmono", display: "swap" });

export const metadata: Metadata = {
  title: { default: "Customer 360 Engine · Kestrel Outdoor B.V.", template: "%s · Customer 360 Engine" },
  description:
    "An end-to-end, open-source customer data and AI system: data contracts, quality monitoring, probabilistic identity resolution, golden profiles, a governed ontology and an agent grounded in it, with evals.",
  openGraph: {
    title: "Customer 360 Engine",
    description: "From six messy systems to one trusted customer view, and an AI agent that only answers through a governed ontology.",
    type: "website",
  },
};

export const viewport: Viewport = { themeColor: "#f7f1e3" };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`${dmsans.variable} ${archivo.variable} ${mono.variable}`}>
      <body className="riso-grain font-sans">
        <Providers>
          <Shell>{children}</Shell>
        </Providers>
      </body>
    </html>
  );
}
