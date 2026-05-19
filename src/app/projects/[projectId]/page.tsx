import { getServerSession } from "next-auth";
import { redirect } from "next/navigation";
import { authOptions } from "@/lib/auth-options";
import { SiteHeader } from "@/components/site-header";
import { ProjectWorkspace } from "@/components/project-workspace";

type Props = { params: Promise<{ projectId: string }> };

export default async function ProjectPage({ params }: Props) {
  const session = await getServerSession(authOptions);
  if (!session) redirect("/login");
  const { projectId } = await params;

  return (
    <div className="min-h-screen bg-stone-50">
      <SiteHeader signedIn />
      <ProjectWorkspace projectId={projectId} />
    </div>
  );
}
