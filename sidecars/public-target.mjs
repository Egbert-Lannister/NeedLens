import { lookup } from "node:dns/promises";

/** Conservative local-network guard for every browser request, including redirects/assets. */
export async function safeTarget(raw) {
  const url = new URL(raw);
  if (!["http:", "https:"].includes(url.protocol) || url.username || url.password) throw new Error("Public HTTP(S) URL required");
  const host = url.hostname;
  if (host === "localhost" || /\.(local|internal|localhost)$/.test(host) || host.includes(":")) throw new Error("Private destination denied");
  const addresses = await lookup(host, { all: true, family: 4 });
  if (!addresses.length || addresses.some(({ address }) => {
    const [a, b] = address.split(".").map(Number);
    return a === 0 || a === 10 || a === 127 || a >= 224 || (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 198 && (b === 18 || b === 19));
  })) throw new Error("Private destination denied");
  return url;
}
