import type { Metadata } from "next";
import { Golos_Text, Literata } from "next/font/google";
import "@xyflow/react/dist/style.css";
import "./globals.css";

// Design system v1 (docs/archive/PRODUCT_PLAN_2026-11-08.md, §5): a Cyrillic grotesk for the
// interface and a Cyrillic book antiqua for names and story headings. Both are self-hosted by
// next/font at build time; the CSS variables let the pair be swapped in one place.
const sans = Golos_Text({ subsets: ["cyrillic", "latin"], variable: "--font-sans", display: "swap" });
const serif = Literata({ subsets: ["cyrillic", "latin"], variable: "--font-serif", display: "swap", axes: ["opsz"] });

export const metadata: Metadata = {
  title: "Family Mind · исследование семьи",
  description:
    "Локальное исследовательское пространство. Только синтетические данные.",
  robots: { index: false, follow: false },
};
export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="ru" className={`${sans.variable} ${serif.variable}`}>
      <body>{children}</body>
    </html>
  );
}
