export type SiteAdapterSite =
  | "stackoverflow"
  | "reddit"
  | "producthunt"
  | "appstore"
  | "googleplay"
  | "twitter"
  | "linkedin"
  | "zhihu"
  | "xiaohongshu"
  | "g2"
  | "capterra"
  | "chromestore"
  | "indiehackers"
  | "hackernews";

export type SiteAdapterComment = {
  content: string;
  author: string | null;
  url: string | null;
  publishedAt: Date | null;
  rating?: number | null;
  metadata: Record<string, unknown>;
};

export type SiteAdapterImport = {
  site: SiteAdapterSite;
  sourceType: string;
  sourceName: string;
  description: string;
  title: string;
  canonicalUrl: string;
  comments: SiteAdapterComment[];
};

export type DetectedSiteUrl =
  | {
      site: "stackoverflow";
      /** Question id, or answer id when the URL is /a/{id} (resolved in adapter). */
      questionId: number;
      seSite: string;
      url: string;
      isAnswerUrl?: boolean;
    }
  | {
      site: "reddit";
      subreddit: string | null;
      postId: string;
      url: string;
    }
  | {
      site: "producthunt";
      slug: string;
      kind: "posts" | "products";
      url: string;
    }
  | {
      site: "appstore";
      appId: string;
      country: string;
      url: string;
    }
  | {
      site: "googleplay";
      packageId: string;
      country: string;
      lang: string;
      url: string;
    }
  | {
      site: "twitter";
      tweetId: string;
      url: string;
    }
  | {
      site: "linkedin";
      pathHint: string | null;
      url: string;
    }
  | {
      site: "zhihu";
      kind: "question" | "answer" | "zhuanlan" | "pin";
      resourceId: string;
      url: string;
    }
  | {
      site: "xiaohongshu";
      noteId: string;
      url: string;
    }
  | {
      site: "g2";
      slug: string;
      url: string;
    }
  | {
      site: "capterra";
      slug: string;
      url: string;
    }
  | {
      site: "chromestore";
      extensionId: string;
      url: string;
    }
  | {
      site: "indiehackers";
      kind: "post" | "product" | "interview" | "other";
      slug: string;
      url: string;
    }
  | {
      site: "hackernews";
      itemId: number;
      url: string;
    };
