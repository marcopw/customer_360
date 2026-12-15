import type { Metadata, Viewport } from "next";
import { Archivo_Black, DM_Sans, JetBrains_Mono } from "next/font/google";
import { Providers } from "@/components/providers";
import { Shell } from "@/components/shell";
import "./globals.css";

const dmsans = DM_Sans({ subsets: ["latin"], variable: "--font-dmsans", display: "swap", weight: ["400", "500", "700"] });
const archivo = Archivo_Black({ subsets: ["latin"], variable: "--font-archivo", display: "swap", weight: "400" });
const mono = JetBrains_Mono({ subsets: ["latin"], variable: "--font-jbmono", display: "swap" });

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
