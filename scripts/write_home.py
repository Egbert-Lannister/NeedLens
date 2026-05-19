content = r'''import Link from "next/link";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth-options";
import { SiteHeader } from "@/components/site-header";

export default async function HomePage() {
  const session = await getServerSession(authOptions);

  return (
    <WRAPPER className="min-h-screen">
      <SiteHeader signedIn={!!session} />
      <main>
        <section className="mx-auto max-w-4xl px-4 py-20 text-center">
          <p className="mb-3 text-sm font-medium uppercase tracking-wide text-teal-700">
            Need2Code
          </p>
          <h1 className="text-4xl font-bold tracking-tight text-stone-900 sm:text-5xl">
            Validate demand before you Vibe Code
          </h1>
          <p className="mx-auto mt-6 max-w-2xl text-lg text-stone-600">
            Turn a product idea into validation hypotheses, research surveys, analysis
            reports, MVP priorities, PRD, and Cursor / Claude Code prompts.
          </p>
          <WRAPPER className="mt-10 flex flex-wrap justify-center gap-4">
            <Link href={session ? "/projects/new" : "/signup"} className="btn btn-primary px-6 py-3">
              Start validating free
            </Link>
            <Link href="/login" className="btn btn-secondary px-6 py-3">
              Log in
            </Link>
          </WRAPPER>
        </section>

        <section className="border-t border-stone-200 bg-white py-16">
          <WRAPPER className="mx-auto grid max-w-5xl gap-8 px-4 md:grid-cols-3">
            {[
              {
                step: "1",
                title: "Idea to Hypotheses",
                desc: "AI breaks your idea into 5-8 testable assumptions.",
              },
              {
                step: "2",
                title: "Survey to Responses",
                desc: "Generate a survey, publish H5 link, or import CSV/Excel.",
              },
              {
                step: "3",
                title: "Insights to Code",
                desc: "Get analysis, PRD, and copy-paste coding prompts.",
              },
            ].map((item) => (
              <WRAPPER key={item.step} className="card">
                <span className="text-2xl font-bold text-teal-600">{item.step}</span>
                <h3 className="mt-2 font-semibold">{item.title}</h3>
                <p className="mt-2 text-sm text-stone-600">{item.desc}</p>
              </WRAPPER>
            ))}
          </WRAPPER>
        </section>

        <section className="mx-auto max-w-3xl px-4 py-16">
          <h2 className="text-center text-2xl font-bold">FAQ</h2>
          <dl className="mt-8 space-y-6">
            <WRAPPER>
              <dt className="font-medium">Is this a survey tool?</dt>
              <dd className="mt-1 text-sm text-stone-600">
                No. The goal is product decisions: whether to build, what MVP to ship,
                and prompts for AI coding tools.
              </dd>
            </WRAPPER>
            <WRAPPER>
              <dt className="font-medium">Do I need an OpenAI key?</dt>
              <dd className="mt-1 text-sm text-stone-600">
                Optional. Without a key, structured mock outputs let you explore the full
                workflow locally.
              </dd>
            </WRAPPER>
          </dl>
        </section>
      </main>
    </WRAPPER>
  );
}
'''
open(r"WORKSPACE\Need2Code\src\app\page.tsx", "w", encoding="utf-8").write(
    content.replace("WRAPPER", "div")
)
