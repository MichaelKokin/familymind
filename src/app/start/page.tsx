import type { Metadata } from "next";
import StartSpace from "@/components/StartSpace";
import { startText as t } from "@/i18n/start";

export const metadata: Metadata = { title: t.pageTitle, description: t.description, robots: { index: false, follow: false } };
export default function StartPage() { return <StartSpace />; }
