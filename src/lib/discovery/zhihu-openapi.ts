/**
 * Zhihu Data Open Platform (developer.zhihu.com) REST client.
 *
 * Docs: https://developer.zhihu.com/docs?key=zhihu_search
 * Auth: Authorization: Bearer <ZHIHU_ACCESS_SECRET>
 *       X-Request-Timestamp: <unix seconds>
 *
 * Endpoints used here:
 *   GET /api/v1/content/zhihu_search?Query=&Count=
 */

export type ZhihuOpenApiItem = {
  Title?: string;
  ContentType?: string;
  ContentID?: string | number;
  Url?: string;
  VoteUpCount?: number;
  CommentCount?: number;
  AuthorName?: string;
  AuthorityLevel?: string;
  EditTime?: number;
  ContentText?: string;
  /** Search may include excerpts without stable comment IDs; not a reply API. */
  CommentInfoList?: unknown[];
};

export type ZhihuOpenApiSearchData = {
  HasMore?: boolean;
  Items?: ZhihuOpenApiItem[];
};

export type ZhihuOpenApiSearchResult = {
  items: ZhihuOpenApiItem[];
  hasMore: boolean;
  rawCode: number;
  message: string;
};

const DEFAULT_BASE = "https://developer.zhihu.com";
const QUERY_MIN = 2;
const QUERY_MAX = 100;
const COUNT_MAX = 10;

export function zhihuAccessSecret() {
  return (
    process.env.ZHIHU_ACCESS_SECRET?.trim() ||
    process.env.ZHIHU_OPENAPI_SECRET?.trim() ||
    ""
  );
}

export function isZhihuOpenApiConfigured() {
  return Boolean(zhihuAccessSecret());
}

function baseUrl() {
  return (
    process.env.ZHIHU_OPENAPI_BASE_URL?.trim().replace(/\/$/, "") ||
    DEFAULT_BASE
  );
}

function clampQuery(query: string) {
  const q = query.replace(/\s+/g, " ").trim();
  if (q.length < QUERY_MIN) {
    throw new Error(
      `Zhihu OpenAPI query must be at least ${QUERY_MIN} characters`
    );
  }
  return q.slice(0, QUERY_MAX);
}

/**
 * Official Zhihu site search (structured Items with Title/ContentText/Url).
 */
export async function searchZhihuOpenApi(
  query: string,
  count = 10,
  opts?: { timeoutMs?: number; signal?: AbortSignal }
): Promise<ZhihuOpenApiSearchResult> {
  const secret = zhihuAccessSecret();
  if (!secret) {
    throw new Error(
      "ZHIHU_ACCESS_SECRET is not set. Create one at https://developer.zhihu.com/personal"
    );
  }

  const q = clampQuery(query);
  const limit = Math.max(1, Math.min(COUNT_MAX, count || COUNT_MAX));
  const url = new URL(`${baseUrl()}/api/v1/content/zhihu_search`);
  url.searchParams.set("Query", q);
  url.searchParams.set("Count", String(limit));

  const controller = new AbortController();
  const timer = setTimeout(
    () => controller.abort(),
    opts?.timeoutMs ?? 30_000
  );

  try {
    const res = await fetch(url.toString(), {
      method: "GET",
      signal: opts?.signal ? AbortSignal.any([controller.signal, opts.signal]) : controller.signal,
      redirect: "error",
      headers: {
        Authorization: `Bearer ${secret}`,
        "X-Request-Timestamp": String(Math.floor(Date.now() / 1000)),
        Accept: "application/json",
        "Content-Type": "application/json",
      },
    });

    const text = await res.text();
    let body: {
      Code?: number;
      Message?: string;
      Data?: ZhihuOpenApiSearchData;
      code?: number;
      message?: string;
      data?: ZhihuOpenApiSearchData;
    } = {};
    try {
      body = JSON.parse(text) as typeof body;
    } catch {
      throw new Error(
        `Zhihu OpenAPI returned non-JSON (${res.status}): ${text.slice(0, 200)}`
      );
    }

    if (res.status === 401 || res.status === 403) {
      throw new Error(
        `Zhihu OpenAPI auth failed (${res.status}). Refresh ZHIHU_ACCESS_SECRET at developer.zhihu.com/personal`
      );
    }
    if (res.status === 429) {
      throw new Error("Zhihu OpenAPI rate/quota limited (HTTP 429)");
    }
    if (!res.ok) {
      throw new Error(
        `Zhihu OpenAPI HTTP ${res.status}: ${body.Message || body.message || text.slice(0, 200)}`
      );
    }

    const code = body.Code ?? body.code ?? 0;
    const message = body.Message || body.message || "";
    if (code !== 0 && code !== 200) {
      // Platform uses business codes: 20001 auth, 30002 quota, etc.
      throw new Error(
        `Zhihu OpenAPI Code=${code}: ${message || "request failed"}`
      );
    }

    const data = body.Data ?? body.data ?? {};
    return {
      items: Array.isArray(data.Items) ? data.Items : [],
      hasMore: Boolean(data.HasMore),
      rawCode: code,
      message,
    };
  } finally {
    clearTimeout(timer);
  }
}
