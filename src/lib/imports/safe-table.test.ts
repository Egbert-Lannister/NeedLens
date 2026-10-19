import { describe, expect, it } from "vitest";
import { createRequire } from "node:module";
import { parseImportTable, readImportForm, MAX_IMPORT_FILE_BYTES, MAX_IMPORT_REQUEST_BYTES } from "./safe-table";

const XLSX: typeof import("xlsx") = createRequire(import.meta.url)("xlsx");
function workbookFile(bookType: "xlsx" | "biff8") {
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([["评论", "作者"], ["中文旧表格测试", "小明"]]), "数据");
  const data = XLSX.write(wb, { type: "buffer", bookType, codepage: 936 });
  return new File([data], bookType === "xlsx" ? "table.xlsx" : "table.xls");
}

describe("bounded isolated table import", () => {
  it("preserves UTF-8 Chinese CSV and exact header mapping", async () => {
    expect(await parseImportTable(new File(["评论,作者\n需要离线功能,小明"], "a.csv"))).toEqual({ headers: ["评论", "作者"], rows: [{ 评论: "需要离线功能", 作者: "小明" }] });
  });
  for (const type of ["xlsx", "biff8"] as const) it(`preserves Chinese ${type} worksheet values`, async () => {
    const table = await parseImportTable(workbookFile(type));
    expect(table.headers).toEqual(["评论", "作者"]);
    expect(table.rows[0]).toEqual({ 评论: "中文旧表格测试", 作者: "小明" });
  });
  it("reads real CP936 BIFF5 LABEL records, independent of SheetJS's Unicode-only writer", async () => {
    const record = (id: number, body: Buffer) => { const head = Buffer.alloc(4); head.writeUInt16LE(id, 0); head.writeUInt16LE(body.length, 2); return Buffer.concat([head, body]); };
    const bof = Buffer.alloc(16); bof.writeUInt16LE(0x0500, 0); bof.writeUInt16LE(0x0010, 2);
    const cp = Buffer.alloc(2); cp.writeUInt16LE(936);
    const dims = Buffer.alloc(10); dims.writeUInt16LE(2, 2); dims.writeUInt16LE(2, 6);
    const labels = [[0, 0, 'c6c0c2db'], [0, 1, 'd7f7d5df'], [1, 0, 'd6d0cec4bec9b1edb8f1b2e2cad4'], [1, 1, 'd0a1c3f7']] as const;
    const data = Buffer.concat([record(0x0809, bof), record(0x0042, cp), record(0x0200, dims), ...labels.map(([row, col, hex]) => {
      const text = Buffer.from(hex, 'hex'); const cell = Buffer.alloc(8); cell.writeUInt16LE(row, 0); cell.writeUInt16LE(col, 2); cell.writeUInt16LE(text.length, 6);
      return record(0x0204, Buffer.concat([cell, text]));
    }), record(0x000a, Buffer.alloc(0))]);
    const table = await parseImportTable(new File([data], 'legacy.xls'));
    expect(table.rows[0]).toEqual({ 评论: '中文旧表格测试', 作者: '小明' });
  });
  it("decodes legacy GBK CSV", async () => {
    // 中文,作者\n测试,小明 in CP936; fixture independent of Unicode parser.
    const bytes = Uint8Array.from([0xd6,0xd0,0xce,0xc4,0x2c,0xd7,0xf7,0xd5,0xdf,0x0a,0xb2,0xe2,0xca,0xd4,0x2c,0xd0,0xa1,0xc3,0xf7]);
    expect((await parseImportTable(new File([bytes], "legacy.csv"))).rows[0]).toEqual({ 中文: "测试", 作者: "小明" });
  });
  it("rejects large files before reading their data", async () => {
    const file = new File([new Uint8Array(MAX_IMPORT_FILE_BYTES + 1)], "large.csv");
    await expect(parseImportTable(file)).rejects.toThrow("10 MB");
  });
  it("rejects malformed archives and XLS disguised text", async () => {
    await expect(parseImportTable(new File(["not zip"], "bad.xlsx"))).rejects.toThrow("ZIP");
    await expect(parseImportTable(new File(["<html>payload</html>"], "bad.xls"))).rejects.toThrow("signature");
  });
  it("does not silently truncate oversized tables", async () => {
    await expect(parseImportTable(new File(["content\n" + "row\n".repeat(10001)], "rows.csv"))).rejects.toThrow("10000");
  });
  it("rejects large cells and dangerous headers", async () => {
    await expect(parseImportTable(new File(["content\n" + "a".repeat(64001)], "cell.csv"))).rejects.toThrow("64000");
    await expect(parseImportTable(new File(["constructor\npayload"], "header.csv"))).rejects.toThrow("Unsafe");
  });
  it("bounds multipart streams as well as Content-Length", async () => {
    const req = new Request("http://local", { method: "POST", headers: { "content-length": String(MAX_IMPORT_REQUEST_BYTES + 1) }, body: "x" });
    await expect(readImportForm(req)).rejects.toThrow("11 MB");
    const chunks = new ReadableStream({ start(c) { c.enqueue(new Uint8Array(MAX_IMPORT_REQUEST_BYTES + 1)); c.close(); } });
    await expect(readImportForm(new Request("http://local", { method: "POST", body: chunks, duplex: "half" } as RequestInit))).rejects.toThrow("11 MB");
  });
  it("preserves the upload preview form workflow", async () => {
    const form = new FormData(); form.set("file", new File(["a\nb"], "a.csv")); form.set("source_name", "用户导入");
    const parsed = await readImportForm(new Request("http://local", { method: "POST", body: form }));
    expect(parsed.get("source_name")).toBe("用户导入");
    expect((parsed.get("file") as File).name).toBe("a.csv");
  });
});
