import { prisma } from "@/lib/db";
import { filterNewSiteComments } from "./dedupe";
import type { SiteAdapterImport } from "./types";

async function getOrCreateSiteEvidenceSource(
  projectId: string,
  payload: SiteAdapterImport
) {
  const existing = await prisma.evidenceSource.findFirst({
    where: {
      projectId,
      type: payload.sourceType,
      name: payload.sourceName,
    },
  });
  if (existing) return existing;
  return prisma.evidenceSource.create({
    data: {
      projectId,
      type: payload.sourceType,
      name: payload.sourceName,
      description: payload.description,
    },
  });
}

export async function persistSiteAdapterImport(input: {
  projectId: string;
  discoveredSourceId: string;
  payload: SiteAdapterImport;
}) {
  const source = await getOrCreateSiteEvidenceSource(
    input.projectId,
    input.payload
  );

  const existingComments = await prisma.publicComment.findMany({
    where: { projectId: input.projectId, sourceId: source.id },
    select: { metadata: true, url: true },
  });

  const existingParsed = existingComments.map((comment) => {
    let metadata: Record<string, unknown> = {};
    if (comment.metadata) {
      try {
        metadata = JSON.parse(comment.metadata) as Record<string, unknown>;
      } catch {
        metadata = {};
      }
    }
    return { metadata, url: comment.url };
  });

  const deduped = filterNewSiteComments(existingParsed, input.payload.comments);

  if (deduped.comments.length > 0) {
    await prisma.publicComment.createMany({
      data: deduped.comments.map((comment) => ({
        projectId: input.projectId,
        sourceId: source.id,
        sourceType: input.payload.sourceType,
        sourceName: source.name,
        content: comment.content,
        author: comment.author,
        rating: typeof comment.rating === "number" ? comment.rating : null,
        url: comment.url,
        publishedAt: comment.publishedAt,
        metadata: JSON.stringify({
          ...comment.metadata,
          discovered_source_id: input.discoveredSourceId,
          site_adapter: input.payload.site,
        }),
      })),
    });
  }

  await prisma.discoveredSource.update({
    where: { id: input.discoveredSourceId },
    data: {
      extracted: true,
      sourceType: input.payload.sourceType,
      platform: input.payload.site,
    },
  });

  // Keep a short ExtractedContent snapshot for audit / UI
  const snapshot = [
    `# ${input.payload.title}`,
    "",
    `URL: ${input.payload.canonicalUrl}`,
    `Adapter: ${input.payload.site}`,
    `Imported records: ${input.payload.comments.length}`,
    `New records: ${deduped.comments.length}`,
  ].join("\n");

  const existingExtracted = await prisma.extractedContent.findFirst({
    where: {
      projectId: input.projectId,
      discoveredSourceId: input.discoveredSourceId,
    },
  });
  if (existingExtracted) {
    await prisma.extractedContent.update({
      where: { id: existingExtracted.id },
      data: {
        title: input.payload.title,
        url: input.payload.canonicalUrl,
        content: snapshot,
        format: "markdown",
        provider: `site:${input.payload.site}`,
      },
    });
  } else {
    await prisma.extractedContent.create({
      data: {
        projectId: input.projectId,
        discoveredSourceId: input.discoveredSourceId,
        title: input.payload.title,
        url: input.payload.canonicalUrl,
        content: snapshot,
        format: "markdown",
        provider: `site:${input.payload.site}`,
      },
    });
  }

  return {
    evidence_source_id: source.id,
    imported: deduped.comments.length,
    skipped: deduped.skipped,
    site: input.payload.site,
  };
}
