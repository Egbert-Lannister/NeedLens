import { NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth-options";
import { assertProjectOwner } from "@/lib/project-access";
import { extractDiscoveredSources } from "@/lib/discovery/url-extractor";
import {
  isWebScrapeConfigured,
  WebScrapeConfigError,
} from "@/lib/discovery/web-scrape-provider";
import { analyzeEvidenceSource } from "@/lib/signals/public-analysis";
import { withCredentialUser } from "@/lib/credential-context";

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

  if (!(await isWebScrapeConfigured())) {
    return NextResponse.json(
      {
        error: "Web scrape is not configured on this server.",
        code: "WEB_SCRAPE_NOT_CONFIGURED",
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
    const result = await withCredentialUser(session.user.id, () => extractDiscoveredSources(projectId, sourceIds));

    let analysis:
      | { status: "success"; insight_id: string }
      | { status: "failed"; warning: string }
      | { status: "skipped"; warning?: string }
      | null = null;

    const analyzeIds =
      result.analyze_source_ids?.length > 0
        ? result.analyze_source_ids
        : result.should_analyze && result.evidence_source_id
          ? [result.evidence_source_id]
          : [];

    if (analyzeIds.length > 0) {
      let lastSuccess: string | null = null;
      const warnings: string[] = [];
      for (const sourceId of analyzeIds) {
        const analysisResult = await analyzeEvidenceSource(
          project,
          sourceId,
          projectId
        );
        if (analysisResult.success) {
          lastSuccess = analysisResult.insight_id;
        } else {
          warnings.push(
            analysisResult.error ??
              "Extraction succeeded but automatic pain analysis failed."
          );
        }
      }
      if (lastSuccess) {
        analysis = { status: "success", insight_id: lastSuccess };
      } else {
        analysis = {
          status: "failed",
          warning:
            warnings[0] ??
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
      site_adapter_hits: result.site_adapter_hits,
      analysis,
    });
  } catch (error) {
    if (error instanceof WebScrapeConfigError) {
      return NextResponse.json(
        { error: error.message, code: "WEB_SCRAPE_NOT_CONFIGURED" },
        { status: 503 }
      );
    }
    const message = error instanceof Error ? error.message : "URL extraction failed";
    return NextResponse.json({ error: message }, { status: 502 });
  }
}
