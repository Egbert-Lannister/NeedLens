import type { DetectedSiteUrl, SiteAdapterImport } from "./types";
import { htmlToPlain, unixToDate } from "./html-utils";

type SeItem = {
  question_id?: number;
  answer_id?: number;
  title?: string;
  body?: string;
  score?: number;
  link?: string;
  creation_date?: number;
  is_accepted?: boolean;
  owner?: { display_name?: string };
};

type SeResponse = {
  items?: SeItem[];
  error_message?: string;
  error_name?: string;
};

const DEFAULT_FILTER = "withbody";

function apiKeyParam() {
  const key = process.env.STACKEXCHANGE_KEY?.trim();
  return key ? `&key=${encodeURIComponent(key)}` : "";
}

async function seFetch(pathAndQuery: string): Promise<SeResponse> {
  const url = `https://api.stackexchange.com/2.3${pathAndQuery}${apiKeyParam()}`;
  const res = await fetch(url, {
    headers: {
      Accept: "application/json",
      "User-Agent": "Need2CodeBot/0.4 (+https://github.com/Egbert-Lannister/NeedLens)",
    },
  });
  if (!res.ok) {
    const text = await res.text();
    throw new Error(`Stack Exchange API failed (${res.status}): ${text.slice(0, 200)}`);
  }
  return (await res.json()) as SeResponse;
}

async function resolveQuestionId(
  detected: Extract<DetectedSiteUrl, { site: "stackoverflow" }>
): Promise<number> {
  if (!detected.isAnswerUrl) return detected.questionId;
  const data = await seFetch(
    `/answers/${detected.questionId}?order=desc&sort=activity&site=${encodeURIComponent(detected.seSite)}&filter=${DEFAULT_FILTER}`
  );
  const qid = data.items?.[0]?.question_id;
  if (!qid) {
    throw new Error("Could not resolve Stack Exchange answer to a question");
  }
  return qid;
}

export async function importStackOverflow(
  detected: Extract<DetectedSiteUrl, { site: "stackoverflow" }>
): Promise<SiteAdapterImport> {
  const questionId = await resolveQuestionId(detected);
  const site = detected.seSite;

  const questionRes = await seFetch(
    `/questions/${questionId}?order=desc&sort=activity&site=${encodeURIComponent(site)}&filter=${DEFAULT_FILTER}`
  );
  if (questionRes.error_message) {
    throw new Error(`Stack Exchange error: ${questionRes.error_message}`);
  }
  const question = questionRes.items?.[0];
  if (!question?.question_id) {
    throw new Error("Stack Exchange question not found");
  }

  const answersRes = await seFetch(
    `/questions/${questionId}/answers?order=desc&sort=votes&site=${encodeURIComponent(site)}&filter=${DEFAULT_FILTER}&pagesize=15`
  );

  const title = String(question.title ?? `Question ${questionId}`);
  const canonicalUrl =
    question.link ??
    `https://${site === "stackoverflow" ? "stackoverflow.com" : `${site}.stackexchange.com`}/questions/${questionId}`;

  const comments = [];

  comments.push({
    content: `# ${title}\n\n${htmlToPlain(question.body ?? "")}`,
    author: question.owner?.display_name ?? null,
    url: canonicalUrl,
    publishedAt: unixToDate(question.creation_date),
    rating: typeof question.score === "number" ? question.score : null,
    metadata: {
      kind: "stackoverflow_question",
      site,
      question_id: questionId,
      score: question.score ?? null,
    },
  });

  for (const answer of answersRes.items ?? []) {
    if (!answer.answer_id) continue;
    const answerUrl =
      answer.link ??
      `${canonicalUrl.replace(/\/$/, "")}/#${answer.answer_id}`;
    const accepted = answer.is_accepted ? " (accepted)" : "";
    comments.push({
      content: `## Answer${accepted} · score ${answer.score ?? 0}\n\n${htmlToPlain(answer.body ?? "")}`,
      author: answer.owner?.display_name ?? null,
      url: answerUrl,
      publishedAt: unixToDate(answer.creation_date),
      rating: typeof answer.score === "number" ? answer.score : null,
      metadata: {
        kind: "stackoverflow_answer",
        site,
        question_id: questionId,
        answer_id: answer.answer_id,
        score: answer.score ?? null,
        is_accepted: Boolean(answer.is_accepted),
      },
    });
  }

  return {
    site: "stackoverflow",
    sourceType: "stackoverflow",
    sourceName: `Stack Overflow · ${title}`.slice(0, 120),
    description: `Structured import from Stack Exchange (${site}) question ${questionId}`,
    title,
    canonicalUrl,
    comments,
  };
}
