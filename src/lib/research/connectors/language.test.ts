import { describe, expect, it } from "vitest";
import { contentLanguage, recheckLegacyLanguage } from "./language";

const spanish = "Revisión automática sobre las fichas del catálogo. Estas son las fuentes que faltan para los productos. Los fabricantes y sus páginas no sustituyen una fuente independiente. Hay que revisar cada ficha con sus enlaces antes de actualizar el catálogo.\n- Cloud Tool — The open source platform for testing and sharing APIs with the team.\n- Local Client — An application for creating requests and working with local files.";
const indonesian = "# User Registration Feature\n## Database and API\nDokumen ini berisi spesifikasi dan tahapan implementasi untuk fitur registrasi user. Buat tabel users dengan struktur berikut. Jika email sudah terdaftar, kembalikan pesan error. Setelah itu gunakan fungsi untuk menyimpan data dalam database dan pastikan password tidak disimpan tanpa hash. Lakukan pengujian dengan aplikasi yang sudah berjalan.\n- The request and response should match the API contract for the user.";
const english = "This application stores your collections locally and lets you review changes with your team. You can import existing requests, but some scripts need manual adjustment because the new client does not support every extension. The documentation explains what is preserved and what cannot be converted.";
describe("conservative content language detection", () => {
  it("detects substantial Chinese text independently of request language", () => expect(contentLanguage("这个笔记软件真的很难用，我希望能够自动同步所有文件并且保留历史记录。", "en")).toMatchObject({ language: "zh", verified: true }));
  it("detects English with word evidence independently of a Chinese request", () => expect(contentLanguage("I have used this application for a year and the sync feature does not work when I need it.", "zh")).toMatchObject({ language: "en", verified: true }));
  it("does not verify short names or source-code-only evidence", () => {
    expect(contentLanguage("NotePro", "zh-CN")).toMatchObject({ language: "zh", verified: false });
    expect(contentLanguage("```js\nconst language = this.name; const other = forSomething;\n```", "en-US")).toMatchObject({ language: "en", verified: false });
  });
  it.each([spanish, indonesian])("does not classify foreign prose as English because embedded descriptions contain English words", text => {
    expect(contentLanguage(text, "en")).toEqual({ language: "en", verified: false, method: "request_hint_unverified" });
  });
  it("recognizes real English product prose without a source/product allowlist", () => {
    expect(contentLanguage(english, "zh")).toEqual({ language: "en", verified: true, method: "content_english_prose_heuristic_v2" });
  });
  it.each([
    "Standardize workspace serialization for Git workflows and migration from other tools.\n- Build a collection importer.\n- Implement an export format for projects and workspaces.",
    "As per the response specification, the first letter should be in capital case but I am seeing all headers in lowercase. Please let me know if there is a configuration to change the same.",
    "The application is an offline client that stores your request files locally. It’s open-source and compatible with existing tools. Test requests with this local client designed for developers who need a reliable testing tool.",
    "Hi everyone, I’m researching alternatives and found a couple of smaller applications. Are there any other alternatives I’m missing?",
    "Hey everyone! I love the application, but sometimes I just want to stay in my terminal and keep things lightweight. I couldn't find a tool with the features I need, so I built one.",
    "It's an inventory management app. All features are free to use.\n- Unlimited folder/item additions\n- Inventory count with plus/minus buttons\n- Inventory quantity can be set with a decimal point\n- Set and highlight threshold\n- Batch operations such as copy/duplicate/color coding\n- Spreadsheet/Save as CSV/Share to SNS\n- Icon badge display for number of items below threshold\n- Home screen widget\n- Dark mode",
  ])("retains ordinary concise English prose and contractions: %s", text => {
    expect(contentLanguage(text, "en")).toMatchObject({ language: "en", verified: true });
  });
  it("does not let an English introduction hide a long foreign-language body", () => {
    expect(contentLanguage(english.repeat(24) + "\n" + indonesian.repeat(40), "en").verified).toBe(false);
  });
  it.each([
    "The and this with from for have using software platform cloud local API client migration repository testing collection",
    "API client with local files and Git",
    "Open Source Platform Software Git Migration Import Export Collection Environment Request Response",
    "```ts\n// The user can import the data and the application will preserve the result.\n```",
    'const message = "The user can import the data and the application will preserve the result.";',
    '{"message":"The user can import the data and the application will preserve the result."}',
    "https://example.org/the/and/this/with/from/have/are/you/can/use/it/now",
    "<!-- The user can import the data and the application will preserve the result. -->",
  ])("keeps ambiguous labels, bags of words, URLs and code unverified: %s", text => {
    expect(contentLanguage(text, "en").verified).toBe(false);
  });
  it("does not label substantial Japanese or mixed-script material Chinese/English", () => {
    expect(contentLanguage("このアプリケーションは便利ですが環境設定と共有作業が必要です。開発者は新機能を確認してください。", "zh").verified).toBe(false);
    expect(contentLanguage(english + "\n这个功能仍然需要检查，不能把另一种语言的原文当作同一个市场的反馈。", "en").verified).toBe(false);
  });
  it("keeps a normally verified legacy English record completely unchanged", () => {
    const original = { text: english, language: "en", metadata: { languageVerified: true, languageDetection: "content_word_heuristic", extra: "preserve" } };
    expect(recheckLegacyLanguage(original)).toBe(original);
    expect(recheckLegacyLanguage(original).metadata).toBe(original.metadata);
  });
  it("downgrades only a weak legacy assertion without translating, relabeling or mutating the original", () => {
    const original = { text: spanish, language: "en", metadata: { languageVerified: true, languageDetection: "content_word_heuristic", extra: "preserve" } };
    const result = recheckLegacyLanguage(original);
    expect(result).toEqual({ ...original, metadata: { ...original.metadata, languageVerified: false, languageDetection: "legacy_word_heuristic_unverified_v2" } });
    expect(original.metadata.languageVerified).toBe(true);
    expect(recheckLegacyLanguage(result)).toBe(result);
    for (const metadata of [undefined, { languageVerified: false, languageDetection: "content_word_heuristic" }, { languageVerified: true, languageDetection: "user_confirmed" }]) {
      const unrelated = { ...original, metadata };
      expect(recheckLegacyLanguage(unrelated)).toBe(unrelated);
    }
  });
});
