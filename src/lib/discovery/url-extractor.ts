import { createHash } from "crypto";
import { prisma } from "@/lib/db";
import { tryImportSiteAdapter } from "./site-adapters";
import {
  scrapeUrl,
  WebScrapeConfigError,
} from "./web-scrape-provider";

const EXTRACTED_SOURCE_TYPE = "extracted_content";
const EXTRACTED_SOURCE_NAME = "Extracted web pages";

function truncateContent(content: string, max = 8000) {
  if (content.length <= max) return content;
  return `${content.slice(0, max)}\n\n[truncated]`;
}

function contentHash(content: string) {
  return createHash("sha256").update(content).digest("hex");
}

function normalizeUrl(url: string) {
  try {
    const parsed = new URL(url.trim());
    parsed.hash = "";
    return parsed.toString().replace(/\/$/, "");
  } catch {
    return url.trim();
  }
}

async function getOrCreateExtractedEvidenceSource(projectId: string) {
  const existing = await prisma.evidenceSource.findFirst({
    where: { projectId, type: EXTRACTED_SOURCE_TYPE, name: EXTRACTED_SOURCE_NAME },
  });
  if (existing) return existing;
  return prisma.evidenceSource.create({
    data: {
      projectId,
      type: EXTRACTED_SOURCE_TYPE,
      name: EXTRACTED_SOURCE_NAME,
      description:
        "Page content extracted from discovered URLs (builtin / Python / Crawl4AI / optional Firecrawl)",
    },
  });
}

export type ExtractBatchResult = {
  extracted: number;
  skipped: number;
  failed: { source_id: string; reason: string }[];
  evidence_source_id: string | null;
  should_analyze: boolean;
  /** Evidence sources that received new records and should be analyzed. */
  analyze_source_ids: string[];
  site_adapter_hits: { source_id: string; site: string; imported: number }[];
};

export async function extractDiscoveredSources(
  projectId: string,
  sourceIds: string[]
): Promise<ExtractBatchResult> {
  const uniqueIds = [...new Set(sourceIds.map(String).filter(Boolean))];
  if (uniqueIds.length === 0) {
    return {
      extracted: 0,
      skipped: 0,
      failed: [],
      evidence_source_id: null,
      should_analyze: false,
      analyze_source_ids: [],
      site_adapter_hits: [],
    };
  }

  const sources = await prisma.discoveredSource.findMany({
    where: { projectId, id: { in: uniqueIds } },
  });
  const sourceMap = new Map(sources.map((source) => [source.id, source]));

  const failed: { source_id: string; reason: string }[] = [];
  const analyzeSourceIds = new Set<string>();
  const siteAdapterHits: ExtractBatchResult["site_adapter_hits"] = [];
  let extracted = 0;
  let skipped = 0;
  let evidenceSourceId: string | null = null;
  let genericEvidenceSourceId: string | null = null;

  for (const sourceId of uniqueIds) {
    const source = sourceMap.get(sourceId);
    if (!source) {
      failed.push({ source_id: sourceId, reason: "Source not found in this project" });
      continue;
    }

    try {
      // Prefer structured community adapters (Reddit / SO / Product Hunt)
      try {
        const adapted = await tryImportSiteAdapter({
          projectId,
          discoveredSourceId: source.id,
          url: source.url,
        });
        if (adapted) {
          if (adapted.imported > 0) {
            extracted += 1;
            analyzeSourceIds.add(adapted.evidence_source_id);
            evidenceSourceId = evidenceSourceId ?? adapted.evidence_source_id;
          } else {
            skipped += 1;
          }
          siteAdapterHits.push({
            source_id: sourceId,
            site: adapted.site,
            imported: adapted.imported,
          });
          continue;
        }
      } catch (adapterError) {
        // Fall through to generic scrape for non-SO pages; SO/Reddit often block generic HTML.
        const message =
          adapterError instanceof Error
            ? adapterError.message
            : "Site adapter failed";
        const detectedHost = (() => {
          try {
            return new URL(source.url).hostname;
          } catch {
            return "";
          }
        })();
        if (
          /stackoverflow|stackexchange|reddit\.com|producthunt\.com|apps\.apple\.com|itunes\.apple\.com|play\.google\.com|twitter\.com|\.x\.com|^x\.com|linkedin\.com|zhihu\.com|xiaohongshu\.com|xhslink\.com|\.g2\.com|^g2\.com|capterra\.com|chromewebstore\.google\.com|chrome\.google\.com|indiehackers\.com/i.test(
            detectedHost
          )
        ) {
          failed.push({
            source_id: sourceId,
            reason: `Site adapter failed: ${message}`,
          });
          continue;
        }
        // otherwise fall through
      }

      const result = await scrapeUrl(source.url);
      const provider = result.provider;
      const normalizedUrl = normalizeUrl(result.url);
      const commentBody = truncateContent(
        `# ${result.title}\n\nURL: ${result.url}\n\n${result.content}`
      );
      const hash = contentHash(commentBody);
      const pageHash = contentHash(result.content);

      if (!genericEvidenceSourceId) {
        genericEvidenceSourceId = (await getOrCreateExtractedEvidenceSource(projectId)).id;
      }
      const pageEvidenceSourceId = genericEvidenceSourceId;
      evidenceSourceId = evidenceSourceId ?? pageEvidenceSourceId;

      const existingExtracted = await prisma.extractedContent.findFirst({
        where: { projectId, discoveredSourceId: source.id, url: normalizedUrl },
      });
      const existingComment = await prisma.publicComment.findFirst({
        where: { projectId, sourceId: pageEvidenceSourceId, url: normalizedUrl },
      });

      const unchanged =
        existingExtracted &&
        contentHash(existingExtracted.content) === pageHash &&
        existingComment &&
        contentHash(existingComment.content) === hash;

      if (unchanged) {
        await prisma.discoveredSource.update({
          where: { id: source.id },
          data: { extracted: true },
        });
        skipped += 1;
        continue;
      }

      await prisma.$transaction(async (tx) => {
        if (existingExtracted) {
          await tx.extractedContent.update({
            where: { id: existingExtracted.id },
            data: {
              title: result.title,
              url: normalizedUrl,
              content: result.content,
              format: result.format,
              provider,
            },
          });
        } else {
          await tx.extractedContent.create({
            data: {
              projectId,
              discoveredSourceId: source.id,
              title: result.title,
              url: normalizedUrl,
              content: result.content,
              format: result.format,
              provider,
            },
          });
        }

        await tx.discoveredSource.update({
          where: { id: source.id },
          data: { extracted: true },
        });
      });

      const duplicateByHash = await prisma.publicComment.findFirst({
        where: {
          projectId,
          sourceId: pageEvidenceSourceId,
          content: commentBody,
          ...(existingComment ? { NOT: { id: existingComment.id } } : {}),
        },
      });

      if (duplicateByHash) {
        skipped += 1;
        extracted += 1;
        analyzeSourceIds.add(pageEvidenceSourceId);
        continue;
      }

      if (existingComment) {
        await prisma.publicComment.update({
          where: { id: existingComment.id },
          data: {
            content: commentBody,
            metadata: JSON.stringify({
              discovered_source_id: source.id,
              provider,
              content_hash: hash,
            }),
          },
        });
      } else {
        await prisma.publicComment.create({
          data: {
            projectId,
            sourceId: pageEvidenceSourceId,
            sourceType: EXTRACTED_SOURCE_TYPE,
            sourceName: EXTRACTED_SOURCE_NAME,
            content: commentBody,
            author: null,
            url: normalizedUrl,
            metadata: JSON.stringify({
              discovered_source_id: source.id,
              provider,
              content_hash: hash,
            }),
          },
        });
      }

      extracted += 1;
      analyzeSourceIds.add(pageEvidenceSourceId);
    } catch (error) {
      if (error instanceof WebScrapeConfigError) {
        throw error;
      }
      failed.push({
        source_id: sourceId,
        reason: error instanceof Error ? error.message : "Extraction failed",
      });
    }
  }

  const analyze_source_ids = [...analyzeSourceIds];
  return {
    extracted,
    skipped,
    failed,
    evidence_source_id: evidenceSourceId ?? analyze_source_ids[0] ?? null,
    should_analyze: analyze_source_ids.length > 0,
    analyze_source_ids,
    site_adapter_hits: siteAdapterHits,
  };
}
