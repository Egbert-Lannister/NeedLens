import { importAppStore } from "./appstore";
import { importCapterra } from "./capterra";
import { importChromeStore } from "./chromestore";
import { detectSiteUrl } from "./detect";
import { importG2 } from "./g2";
import { importGooglePlay } from "./googleplay";
import { persistSiteAdapterImport } from "./import";
import { importHackerNews } from "./hackernews";
import { importIndieHackers } from "./indiehackers";
import { importLinkedIn } from "./linkedin";
import { importProductHunt } from "./producthunt";
import { importReddit } from "./reddit";
import { importStackOverflow } from "./stackoverflow";
import { importTwitter } from "./twitter";
import { importXiaohongshu } from "./xiaohongshu";
import { importZhihu } from "./zhihu";
import type { SiteAdapterImport } from "./types";

export { detectSiteUrl } from "./detect";
export type { SiteAdapterImport, SiteAdapterSite } from "./types";

async function runAdapter(
  detected: NonNullable<ReturnType<typeof detectSiteUrl>>
): Promise<SiteAdapterImport> {
  switch (detected.site) {
    case "stackoverflow":
      return importStackOverflow(detected);
    case "reddit":
      return importReddit(detected);
    case "producthunt":
      return importProductHunt(detected);
    case "appstore":
      return importAppStore(detected);
    case "googleplay":
      return importGooglePlay(detected);
    case "twitter":
      return importTwitter(detected);
    case "linkedin":
      return importLinkedIn(detected);
    case "zhihu":
      return importZhihu(detected);
    case "xiaohongshu":
      return importXiaohongshu(detected);
    case "g2":
      return importG2(detected);
    case "capterra":
      return importCapterra(detected);
    case "chromestore":
      return importChromeStore(detected);
    case "indiehackers":
      return importIndieHackers(detected);
    case "hackernews":
      return importHackerNews(detected);
    default: {
      const _exhaustive: never = detected;
      return _exhaustive;
    }
  }
}

/**
 * If URL matches a known community/store adapter, import structured records.
 * Returns null when the URL is not a supported site page.
 */
export async function tryImportSiteAdapter(input: {
  projectId: string;
  discoveredSourceId: string;
  url: string;
}) {
  const detected = detectSiteUrl(input.url);
  if (!detected) return null;

  const payload = await runAdapter(detected);

  if (payload.comments.length === 0) {
    throw new Error(`${detected.site} adapter returned no records`);
  }

  return persistSiteAdapterImport({
    projectId: input.projectId,
    discoveredSourceId: input.discoveredSourceId,
    payload,
  });
}

/** Direct adapter invoke for smoke tests (no DB). */
export async function fetchSiteAdapterPayload(url: string) {
  const detected = detectSiteUrl(url);
  if (!detected) return null;
  return runAdapter(detected);
}
