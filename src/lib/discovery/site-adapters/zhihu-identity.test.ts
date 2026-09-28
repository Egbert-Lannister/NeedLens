import { describe, expect, it } from "vitest";
import { itemMatchesUrl } from "./zhihu";
describe("Zhihu exact requested-resource identity", () => {
  it("allows an answer for its parent question", () => expect(itemMatchesUrl({ Url: "https://www.zhihu.com/question/123/answer/456" }, "https://www.zhihu.com/question/123", "123")).toBe(true));
  it("never substitutes a different answer under the same question", () => expect(itemMatchesUrl({ Url: "https://www.zhihu.com/question/123/answer/789" }, "https://www.zhihu.com/question/123/answer/456", "123")).toBe(false));
  it("rejects prefix question IDs and foreign domains", () => {
    expect(itemMatchesUrl({ Url: "https://www.zhihu.com/question/1234/answer/456" }, "https://www.zhihu.com/question/123", "123")).toBe(false);
    expect(itemMatchesUrl({ Url: "https://evil.example/question/123" }, "https://www.zhihu.com/question/123", "123")).toBe(false);
  });
});
