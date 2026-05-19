import Link from "next/link";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth-options";
import { prisma } from "@/lib/db";
import { SiteHeader } from "@/components/site-header";
import { PROJECT_STATUSES } from "@/lib/utils";

export default async function DashboardPage() {
  const session = await getServerSession(authOptions);
  if (!session?.user?.id) return null;

  const projects = await prisma.project.findMany({
    where: { userId: session.user.id },
    orderBy: { updatedAt: "desc" },
    include: {
      surveys: { include: { _count: { select: { responses: true } } } },
    },
  });

  return (
    <div className="min-h-screen">
      <SiteHeader signedIn />
      <main className="mx-auto max-w-5xl px-4 py-10">
        <div className="flex items-center justify-between">
          <h1 className="text-2xl font-bold">Your projects</h1>
          <Link href="/projects/new" className="btn btn-primary">
            New project
          </Link>
        </div>
        {projects.length === 0 ? (
          <div className="card mt-8 text-center">
            <p className="text-stone-600">No projects yet. Create your first validation.</p>
            <Link href="/projects/new" className="btn btn-primary mt-4 inline-flex">
              Create project
            </Link>
          </div>
        ) : (
          <div className="mt-6 grid gap-4">
            {projects.map((p) => {
              const responses = p.surveys.reduce((s, sv) => s + sv._count.responses, 0);
              return (
                <Link
                  key={p.id}
                  href={`/projects/${p.id}`}
                  className="card block transition hover:border-teal-300"
                >
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <h2 className="font-semibold">{p.title}</h2>
                    <span className="rounded-full bg-teal-50 px-2 py-0.5 text-xs text-teal-800">
                      {PROJECT_STATUSES[p.status] ?? p.status}
                    </span>
                  </div>
                  <p className="mt-2 line-clamp-2 text-sm text-stone-600">{p.ideaDescription}</p>
                  <div className="mt-3 flex gap-4 text-xs text-stone-500">
                    <span>{responses} responses</span>
                    <span>Updated {new Date(p.updatedAt).toLocaleDateString()}</span>
                  </div>
                </Link>
              );
            })}
          </div>
        )}
      </main>
    </div>
  );
}
