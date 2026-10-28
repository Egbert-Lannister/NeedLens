import { extractFromHtml } from "./html-extract";

/** Pure processing boundary: fetching, authorization and persistence belong to callers. */
export type ExtractedDocument = { title: string; content: string };
export type DocumentExtractor = (html: string) => ExtractedDocument;

export function extractDocument(
  html: string,
  extractor: DocumentExtractor = extractFromHtml,
): ExtractedDocument {
  const result = extractor(html);
  if (typeof result.title !== "string" || typeof result.content !== "string") {
    throw new Error("Invalid document extraction result");
  }
  return result;
}
