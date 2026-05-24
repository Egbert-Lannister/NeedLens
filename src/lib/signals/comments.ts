import Papa from "papaparse";
import * as XLSX from "xlsx";
import {
  SIGNAL_SOURCE_TYPES,
  type NormalizedComment,
  type SignalSourceType,
} from "./types";

const MAX_COMMENT_LENGTH = 4000;

export function normalizeSourceType(value: unknown): SignalSourceType {
  const raw = String(value ?? "other").trim();
  return SIGNAL_SOURCE_TYPES.includes(raw as SignalSourceType)
    ? (raw as SignalSourceType)
    : "other";
}

export function normalizeCommentText(value: unknown): string {
  return String(value ?? "")
    .replace(/\r\n/g, "\n")
    .replace(/\t/g, " ")
    .replace(/[ ]{2,}/g, " ")
    .trim()
    .slice(0, MAX_COMMENT_LENGTH);
}

export function commentsFromPastedText(text: string): NormalizedComment[] {
  return text
    .split(/\n{2,}|\n[-*]\s+|\n\d+[.)]\s+/)
    .map((item) => normalizeCommentText(item))
    .filter(Boolean)
    .map((content) => ({ content }));
}

function firstValue(row: Record<string, unknown>, keys: string[]) {
  const lowerMap = new Map(
    Object.entries(row).map(([key, value]) => [key.toLowerCase().trim(), value])
  );
  for (const key of keys) {
    const value = lowerMap.get(key);
    if (value !== undefined && value !== null && String(value).trim()) return value;
  }
  return null;
}

export function normalizeRowsToComments(rows: Record<string, unknown>[]) {
  return rows
    .map((row): NormalizedComment | null => {
      const content = normalizeCommentText(
        firstValue(row, ["content", "comment", "review", "text", "正文", "评论", "评价"])
      );
      if (!content) return null;
      const ratingRaw = firstValue(row, ["rating", "score", "stars", "评分"]);
      const rating = ratingRaw === null ? null : Number(ratingRaw);
      const publishedRaw = firstValue(row, ["published_at", "date", "created_at", "时间", "日期"]);
      const publishedAt =
        publishedRaw && !Number.isNaN(Date.parse(String(publishedRaw)))
          ? new Date(String(publishedRaw))
          : null;
      return {
        content,
        author: firstValue(row, ["author", "user", "name", "用户", "作者"]) as string | null,
        rating: Number.isFinite(rating) ? rating : null,
        url: firstValue(row, ["url", "link", "链接"]) as string | null,
        publishedAt,
        metadata: row,
      };
    })
    .filter((item): item is NormalizedComment => Boolean(item));
}

export type CommentImportMapping = {
  content?: string;
  author?: string;
  rating?: string;
  url?: string;
  publishedAt?: string;
  competitorName?: string;
};

const mappingCandidates: Record<keyof CommentImportMapping, string[]> = {
  content: ["content", "comment", "review", "text", "body", "正文", "评论", "评价"],
  author: ["author", "user", "username", "name", "用户", "作者"],
  rating: ["rating", "score", "stars", "评分"],
  url: ["url", "link", "permalink", "链接"],
  publishedAt: ["published_at", "publishedat", "date", "created_at", "time", "时间", "日期"],
  competitorName: ["competitor", "competitor_name", "product", "app", "brand", "竞品", "产品"],
};

export function guessCommentMapping(headers: string[]): CommentImportMapping {
  const normalized = headers.map((header) => ({
    original: header,
    key: header.toLowerCase().trim().replace(/\s+/g, "_"),
  }));
  const mapping: CommentImportMapping = {};

  for (const [target, candidates] of Object.entries(mappingCandidates) as [
    keyof CommentImportMapping,
    string[],
  ][]) {
    const match = normalized.find((header) => candidates.includes(header.key));
    if (match) mapping[target] = match.original;
  }
  return mapping;
}

export function rowsToCommentsWithMapping(
  rows: Record<string, unknown>[],
  mapping: CommentImportMapping
) {
  return rows
    .map((row): NormalizedComment | null => {
      const content = normalizeCommentText(mapping.content ? row[mapping.content] : "");
      if (!content) return null;
      const ratingRaw = mapping.rating ? row[mapping.rating] : null;
      const rating = ratingRaw === null || ratingRaw === undefined ? null : Number(ratingRaw);
      const publishedRaw = mapping.publishedAt ? row[mapping.publishedAt] : null;
      const publishedAt =
        publishedRaw && !Number.isNaN(Date.parse(String(publishedRaw)))
          ? new Date(String(publishedRaw))
          : null;
      return {
        content,
        author: mapping.author ? String(row[mapping.author] ?? "").trim() || null : null,
        rating: Number.isFinite(rating) ? rating : null,
        url: mapping.url ? String(row[mapping.url] ?? "").trim() || null : null,
        publishedAt,
        metadata: {
          ...row,
          competitorName: mapping.competitorName
            ? String(row[mapping.competitorName] ?? "").trim()
            : undefined,
        },
      };
    })
    .filter((item): item is NormalizedComment => Boolean(item));
}

export async function parseCommentImportRows(file: File) {
  const buffer = Buffer.from(await file.arrayBuffer());
  const name = file.name.toLowerCase();

  if (name.endsWith(".csv")) {
    const text = buffer.toString("utf-8");
    const parsed = Papa.parse<Record<string, unknown>>(text, {
      header: true,
      skipEmptyLines: true,
    });
    const rows = parsed.data;
    const headers = parsed.meta.fields ?? Object.keys(rows[0] ?? {});
    return { headers, rows };
  }

  if (name.endsWith(".xlsx") || name.endsWith(".xls")) {
    const wb = XLSX.read(buffer, { type: "buffer" });
    const sheet = wb.Sheets[wb.SheetNames[0]];
    const rows = XLSX.utils.sheet_to_json<Record<string, unknown>>(sheet);
    const headers = Object.keys(rows[0] ?? {});
    return { headers, rows };
  }

  throw new Error("Only CSV and Excel files are supported");
}

export async function parseCommentImportFile(file: File): Promise<NormalizedComment[]> {
  const { rows } = await parseCommentImportRows(file);
  return normalizeRowsToComments(rows);
}

export function validateComments(comments: NormalizedComment[]) {
  if (comments.length === 0) {
    return "No valid comments found. Add a content/comment/review column or paste comments.";
  }
  if (comments.some((comment) => comment.content.length > MAX_COMMENT_LENGTH)) {
    return "Some comments are too long.";
  }
  return null;
}
