"use client";

import { useParams, useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { LanguageSwitch } from "@/components/language-switch";
import { useLocale } from "@/components/locale-provider";

type PublicQuestion = {
  id: string;
  type: string;
  title: string;
  description?: string | null;
  required: boolean;
  options: string[];
};

type PublicSurvey = {
  title: string;
  description?: string | null;
  status: string;
  questions: PublicQuestion[];
};

export default function PublicSurveyPage() {
  const { publicId } = useParams<{ publicId: string }>();
  const router = useRouter();
  const { t } = useLocale();
  const [survey, setSurvey] = useState<PublicSurvey | null>(null);
  const [answers, setAnswers] = useState<Record<string, string | string[]>>({});
  const [error, setError] = useState("");
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    const key = `n2c_submitted_${publicId}`;
    if (typeof window !== "undefined" && localStorage.getItem(key)) {
      setError(t("publicSurvey.alreadySubmitted"));
    }
    fetch(`/api/public/surveys/${publicId}`)
      .then((r) => r.json())
      .then((d) => {
        if (d.survey) setSurvey(d.survey);
        else setError(d.error || t("publicSurvey.notFound"));
      });
  }, [publicId, t]);

  function setAnswer(qid: string, value: string | string[]) {
    setAnswers((a) => ({ ...a, [qid]: value }));
  }

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setSubmitting(true);
    const respondentId =
      typeof window !== "undefined"
        ? localStorage.getItem("n2c_rid") ||
          (() => {
            const id = crypto.randomUUID();
            localStorage.setItem("n2c_rid", id);
            return id;
          })()
        : undefined;

    const res = await fetch(`/api/public/surveys/${publicId}/responses`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        answers,
        respondent_id: respondentId,
        source: "h5",
      }),
    });
    const data = await res.json();
    setSubmitting(false);
    if (res.ok) {
      localStorage.setItem(`n2c_submitted_${publicId}`, "1");
      const msg = encodeURIComponent(
        data.thank_you_message || t("publicSurvey.defaultThanks")
      );
      router.push(`/s/${publicId}/thanks?msg=${msg}`);
    } else {
      setError(data.error || t("publicSurvey.submitFailed"));
    }
  }

  if (survey?.status === "closed") {
    return (
      <div className="flex min-h-screen flex-col">
        <div className="flex items-center justify-between px-4 py-4">
          <span className="text-sm font-bold text-teal-700">Need2Code</span>
          <LanguageSwitch />
        </div>
        <div className="flex flex-1 items-center justify-center p-6 text-center">
          <p>{t("publicSurvey.closed")}</p>
        </div>
      </div>
    );
  }

  if (!survey) {
    return (
      <div className="flex min-h-screen flex-col">
        <div className="flex items-center justify-between px-4 py-4">
          <span className="text-sm font-bold text-teal-700">Need2Code</span>
          <LanguageSwitch />
        </div>
        <div className="flex flex-1 items-center justify-center p-6">
          <p className="text-stone-500">{error || t("common.loading")}</p>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-stone-50 px-4 py-8">
      <div className="mx-auto mb-4 flex max-w-lg items-center justify-between">
        <span className="text-sm font-bold text-teal-700">Need2Code</span>
        <LanguageSwitch />
      </div>
      <form onSubmit={onSubmit} className="mx-auto max-w-lg">
        <h1 className="text-xl font-bold text-stone-900">{survey.title}</h1>
        {survey.description && (
          <p className="mt-2 text-sm text-stone-600">{survey.description}</p>
        )}
        {error && <p className="mt-4 text-sm text-red-600">{error}</p>}
        <div className="mt-6 space-y-6">
          {survey.questions.map((q) => (
            <div key={q.id} className="rounded-xl border bg-white p-4">
              <label className="font-medium">
                {q.title}
                {q.required && <span className="text-red-500"> *</span>}
              </label>
              {q.description && (
                <p className="mt-1 text-xs text-stone-500">{q.description}</p>
              )}
              {q.type === "text" && (
                <textarea
                  className="input mt-2 min-h-[80px]"
                  required={q.required}
                  onChange={(e) => setAnswer(q.id, e.target.value)}
                />
              )}
              {q.type === "number" && (
                <input
                  type="number"
                  className="input mt-2"
                  required={q.required}
                  onChange={(e) => setAnswer(q.id, e.target.value)}
                />
              )}
              {q.type === "rating" && (
                <div className="mt-3 flex flex-wrap gap-2">
                  {q.options.map((o) => {
                    const selected = answers[q.id] === o;
                    return (
                      <button
                        key={o}
                        type="button"
                        className={`min-w-10 rounded-lg border px-3 py-2 text-sm font-medium ${
                          selected
                            ? "border-teal-600 bg-teal-50 text-teal-800"
                            : "border-stone-200 bg-white text-stone-700"
                        }`}
                        onClick={() => setAnswer(q.id, o)}
                      >
                        {o}
                      </button>
                    );
                  })}
                </div>
              )}
              {(q.type === "single_choice" || q.type === "multiple_choice") && (
                <div className="mt-2 space-y-2">
                  {q.options.map((o) => (
                    <label key={o} className="flex items-center gap-2 text-sm">
                      <input
                        type={q.type === "multiple_choice" ? "checkbox" : "radio"}
                        name={q.id}
                        required={q.required && q.type === "single_choice"}
                        onChange={(e) => {
                          if (q.type === "multiple_choice") {
                            const prev = (answers[q.id] as string[]) || [];
                            const next = e.target.checked
                              ? [...prev, o]
                              : prev.filter((x) => x !== o);
                            setAnswer(q.id, next);
                          } else {
                            setAnswer(q.id, o);
                          }
                        }}
                      />
                      {o}
                    </label>
                  ))}
                </div>
              )}
            </div>
          ))}
        </div>
        <button
          type="submit"
          className="btn btn-primary mt-8 w-full py-3"
          disabled={submitting}
        >
          {submitting ? t("publicSurvey.submitting") : t("publicSurvey.submit")}
        </button>
        <p className="mt-4 text-center text-xs text-stone-400">{t("publicSurvey.poweredBy")}</p>
      </form>
    </div>
  );
}
