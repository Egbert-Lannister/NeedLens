import { NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth-options";
import { assertProjectOwner } from "@/lib/project-access";
import { isFirecrawlConfigured } from "@/lib/discovery/firecrawl-provider";
import { extractDiscoveredSources } from "@/lib/discovery/url-extractor";
import { FirecrawlConfigError } from "@/lib/discovery/firecrawl-provider";
import { analyzeEvidenceSource } from "@/lib/signals/public-analysis";

type Params = { params: Promise<{ projectId: string }> };

export async function POST(req: Request, { params }: Params) {
  const session = await getServerSession(authOptions);
  if (!session?.user?.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { projectId } = await params;
  let project: Awaited<ReturnType<typeof assertProjectOwner>>;
  try {
    project = await assertProjectOwner(projectId, session.user.id);
  } catch {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }

  if (!(await isFirecrawlConfigured())) {
    return NextResponse.json(
      {
        error:
          "Firecrawl API key is not configured. Add it in Settings (/settings).",
        code: "FIRECRAWL_NOT_CONFIGURED",
      },
      { status: 503 }
    );
  }

  const body = await req.json().catch(() => ({}));
  const sourceIds = Array.isArray(body.source_ids ?? body.sourceIds)
    ? (body.source_ids ?? body.sourceIds).map(String)
    : [];

  if (sourceIds.length === 0) {
    return NextResponse.json({ error: "At least one source_id is required" }, { status: 400 });
  }

  try {
    const result = await extractDiscoveredSources(projectId, sourceIds);

    let analysis:
      | { status: "success"; insight_id: string }
      | { status: "failed"; warning: string }
      | { status: "skipped"; warning?: string }
      | null = null;

    if (result.evidence_source_id && result.should_analyze) {
      const analysisResult = await analyzeEvidenceSource(
        project,
        result.evidence_source_id,
        projectId
      );
      if (analysisResult.success) {
        analysis = { status: "success", insight_id: analysisResult.insight_id };
      } else {
        analysis = {
          status: "failed",
          warning:
            analysisResult.error ??
            "Extraction succeeded but automatic pain analysis failed. Analyze manually in Public pains.",
        };
      }
    } else if (result.skipped > 0 && result.extracted === 0 && result.evidence_source_id) {
      analysis = {
        status: "skipped",
        warning: "All URLs were unchanged duplicates. Existing analysis remains available.",
      };
    }

    return NextResponse.json({
      extracted: result.extracted,
      skipped: result.skipped,
      failed: result.failed,
      evidence_source_id: result.evidence_source_id,
      analysis,
    });
  } catch (error) {
    if (error instanceof FirecrawlConfigError) {
      return NextResponse.json(
        { error: error.message, code: "FIRECRAWL_NOT_CONFIGURED" },
        { status: 503 }
      );
    }
    const message = error instanceof Error ? error.message : "URL extraction failed";
    return NextResponse.json({ error: message }, { status: 502 });
  }
}
