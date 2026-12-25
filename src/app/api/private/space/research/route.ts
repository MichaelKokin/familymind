import { researchGET, researchPOST } from "@/private-case/research-api";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
// A search runs in the background after the response; the local server keeps it alive.
export const maxDuration = 300;
export const GET = researchGET;
export const POST = researchPOST;
