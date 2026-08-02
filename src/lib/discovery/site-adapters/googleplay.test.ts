import { describe, expect, it } from "vitest";
import { buildGooglePlayLocaleAttempts } from "./googleplay";

describe("buildGooglePlayLocaleAttempts", () => {
  it("dedupes preferred us/en against fallbacks", () => {
    expect(buildGooglePlayLocaleAttempts({ lang: "en", country: "us" })).toEqual([
      { lang: "en", country: "us" },
      { lang: "en", country: "sg" },
      { lang: "en", country: "gb" },
    ]);
  });

  it("keeps preferred locale first", () => {
    expect(buildGooglePlayLocaleAttempts({ lang: "zh", country: "cn" })[0]).toEqual({
      lang: "zh",
      country: "cn",
    });
  });
});
