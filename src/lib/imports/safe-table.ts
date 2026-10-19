import { spawn } from "node:child_process";
import { join } from "node:path";

export const MAX_IMPORT_FILE_BYTES = 10 * 1024 * 1024;
export const MAX_IMPORT_REQUEST_BYTES = 11 * 1024 * 1024;
export type ImportedTable = { headers: string[]; rows: Record<string, unknown>[] };
export class ImportLimitError extends Error {}

/** Reject oversized chunked uploads before request.formData buffers the body. */
async function readImportBody(req: Request) {
  if (Number(req.headers.get("content-length") || 0) > MAX_IMPORT_REQUEST_BYTES) throw new ImportLimitError("Upload exceeds 11 MB request limit");
  const reader = req.body?.getReader();
  if (!reader) throw new Error("Missing upload body");
  const chunks: Uint8Array[] = [];
  let size = 0;
  let timer: ReturnType<typeof setTimeout>;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => { void reader.cancel(); reject(new ImportLimitError("Upload timed out")); }, 30_000);
  });
  try {
    while (true) {
      const next = await Promise.race([reader.read(), timeout]);
      if (next.done) break;
      size += next.value.byteLength;
      if (size > MAX_IMPORT_REQUEST_BYTES) throw new ImportLimitError("Upload exceeds 11 MB request limit");
      chunks.push(next.value);
    }
    const body = new Uint8Array(size);
    let offset = 0;
    for (const chunk of chunks) { body.set(chunk, offset); offset += chunk.length; }
    return body;
  } finally { clearTimeout(timer!); void reader.cancel().catch(() => undefined); }
}

export async function readImportForm(req: Request) {
  return new Response(await readImportBody(req), { headers: { "content-type": req.headers.get("content-type") || "" } }).formData();
}

export async function readImportJson(req: Request): Promise<Record<string, unknown>> {
  const value: unknown = JSON.parse(new TextDecoder().decode(await readImportBody(req)));
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Import body must be an object");
  return value as Record<string, unknown>;
}

export async function parseImportTable(file: File): Promise<ImportedTable> {
  if (!(file instanceof File)) throw new Error("A file is required");
  if (!/\.(csv|xlsx|xls)$/i.test(file.name)) throw new Error("Only CSV, XLS and XLSX files are supported");
  if (file.size > MAX_IMPORT_FILE_BYTES) throw new ImportLimitError("File exceeds 10 MB");
  if (!file.size) throw new Error("File is empty");
  const data = Buffer.from(await file.arrayBuffer());
  if (data.length > MAX_IMPORT_FILE_BYTES) throw new ImportLimitError("File exceeds 10 MB");
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ["--max-old-space-size=128", "--max-semi-space-size=8", join(process.cwd(), "src/lib/imports/table-worker.cjs")], {
      stdio: ["ignore", "ignore", "ignore", "ipc"], windowsHide: true,
    });
    let settled = false;
    const finish = (error?: Error, result?: ImportedTable) => {
      if (settled) return;
      settled = true; clearTimeout(timer); child.kill();
      if (error) reject(error); else resolve(result!);
    };
    const timer = setTimeout(() => finish(new ImportLimitError("Parsing exceeded 10 seconds; split the file into smaller files")), 10_000);
    child.once("error", () => finish(new Error("Could not start isolated import parser")));
    child.once("exit", () => finish(new ImportLimitError("Parser stopped; file may exceed the 128 MB parser memory limit")));
    child.once("message", (message: { result?: ImportedTable; error?: string }) => {
      if (message.error) finish(new Error(message.error));
      else if (message.result) finish(undefined, message.result);
      else finish(new Error("Invalid parser result"));
    });
    child.send!({ name: file.name.toLowerCase(), data: data.toString("base64") }, (error) => { if (error) finish(new Error("Could not send file to parser")); });
  });
}
