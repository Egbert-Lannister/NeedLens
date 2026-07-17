import { createHash } from "crypto";
import { prisma } from "@/lib/db";
import {
  FirecrawlConfigError,
  scrapeUrlWithFirecrawl,
} from "./firecrawl-provider";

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
      description: "Page content extracted via Firecrawl from discovered URLs",
    },
  });
}

export type ExtractBatchResult = {
  extracted: number;
  skipped: number;
  failed: { source_id: string; reason: string }[];
  evidence_source_id: string | null;
  should_analyze: boolean;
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
    };
  }

  const sources = await prisma.discoveredSource.findMany({
    where: { projectId, id: { in: uniqueIds } },
  });
  const sourceMap = new Map(sources.map((source) => [source.id, source]));

  const failed: { source_id: string; reason: string }[] = [];
  let extracted = 0;
  let skipped = 0;
  let evidenceSourceId: string | null = null;
  let shouldAnalyze = false;

  for (const sourceId of uniqueIds) {
    const source = sourceMap.get(sourceId);
    if (!source) {
      failed.push({ source_id: sourceId, reason: "Source not found in this project" });
      continue;
    }

    try {
      const result = await scrapeUrlWithFirecrawl(source.url);
      const normalizedUrl = normalizeUrl(result.url);
      const commentBody = truncateContent(
        `# ${result.title}\n\nURL: ${result.url}\n\n${result.content}`
      );
      const hash = contentHash(commentBody);
      const pageHash = contentHash(result.content);

      if (!evidenceSourceId) {
        evidenceSourceId = (await getOrCreateExtractedEvidenceSource(projectId)).id;
      }

      const existingExtracted = await prisma.extractedContent.findFirst({
        where: { projectId, discoveredSourceId: source.id, url: normalizedUrl },
      });
      const existingComment = await prisma.publicComment.findFirst({
        where: { projectId, sourceId: evidenceSourceId, url: normalizedUrl },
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
              provider: "firecrawl",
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
              provider: "firecrawl",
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
          sourceId: evidenceSourceId,
          content: commentBody,
          ...(existingComment ? { NOT: { id: existingComment.id } } : {}),
        },
      });

      if (duplicateByHash) {
        skipped += 1;
        extracted += 1;
        shouldAnalyze = true;
        continue;
      }

      if (existingComment) {
        await prisma.publicComment.update({
          where: { id: existingComment.id },
          data: {
            content: commentBody,
            metadata: JSON.stringify({
              discovered_source_id: source.id,
              provider: "firecrawl",
              content_hash: hash,
            }),
          },
        });
      } else {
        await prisma.publicComment.create({
          data: {
            projectId,
            sourceId: evidenceSourceId,
            sourceType: EXTRACTED_SOURCE_TYPE,
            sourceName: EXTRACTED_SOURCE_NAME,
            content: commentBody,
            author: null,
            url: normalizedUrl,
            metadata: JSON.stringify({
              discovered_source_id: source.id,
              provider: "firecrawl",
              content_hash: hash,
            }),
          },
        });
      }

      extracted += 1;
      shouldAnalyze = true;
    } catch (error) {
      if (error instanceof FirecrawlConfigError) {
        throw error;
      }
      failed.push({
        source_id: sourceId,
        reason: error instanceof Error ? error.message : "Extraction failed",
      });
    }
  }

  return {
    extracted,
    skipped,
    failed,
    evidence_source_id: evidenceSourceId,
    should_analyze: shouldAnalyze,
  };
}
