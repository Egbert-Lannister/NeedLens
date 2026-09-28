import { describe, expect, it } from "vitest";
import { contentLanguage } from "./language";
describe("conservative content language detection", () => {
  it("detects substantial Chinese text independently of request language", () => expect(contentLanguage("这个笔记软件真的很难用，我希望能够自动同步所有文件并且保留历史记录。", "en")).toMatchObject({ language: "zh", verified: true }));
  it("detects English with word evidence independently of a Chinese request", () => expect(contentLanguage("I have used this application for a year and the sync feature does not work when I need it.", "zh")).toMatchObject({ language: "en", verified: true }));
  it("does not verify short names or source-code-only evidence", () => {
    expect(contentLanguage("NotePro", "zh-CN")).toMatchObject({ language: "zh", verified: false });
    expect(contentLanguage("```js\nconst language = this.name; const other = forSomething;\n```", "en-US")).toMatchObject({ language: "en", verified: false });
  });
});
