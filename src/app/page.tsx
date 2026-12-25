import { redirect } from "next/navigation";
import WorkspaceApp from "@/components/WorkspaceApp";

// The root is the synthetic M0 demo. On the founder's hosting (FAMILYMIND_HOME=case)
// the front door is the private space instead; the env is read per request, not at build.
export const dynamic = "force-dynamic";

export default function Page() {
  if (process.env.FAMILYMIND_HOME === "case") redirect("/case/explore");
  return <WorkspaceApp />;
}
