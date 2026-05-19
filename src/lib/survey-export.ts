import type { SurveyQuestion } from "@prisma/client";
import { parseJson } from "@/lib/utils";

export function surveyToMarkdown(
  title: string,
  description: string | null,
  questions: SurveyQuestion[]
) {
  const lines = [`# ${title}`, ""];
  if (description) {
    lines.push(description, "");
  }
  questions.forEach((q, i) => {
    const opts = parseJson<string[]>(q.options, []);
    lines.push(`## ${i + 1}. ${q.title}${q.required ? " *" : ""}`);
    if (q.description) lines.push(q.description);
    if (q.validationGoal) lines.push(`> Validates: ${q.validationGoal}`);
    if (opts.length) {
      opts.forEach((o) => lines.push(`- [ ] ${o}`));
    }
    lines.push("");
  });
  return lines.join("\n");
}

export function surveyToPlainText(
  title: string,
  description: string | null,
  questions: SurveyQuestion[]
) {
  const lines = [title, description ?? "", "---"];
  questions.forEach((q, i) => {
    const opts = parseJson<string[]>(q.options, []);
    lines.push(`${i + 1}. ${q.title}${q.required ? " (required)" : ""}`);
    if (q.description) lines.push(`   ${q.description}`);
    opts.forEach((o) => lines.push(`   - ${o}`));
  });
  return lines.join("\n");
}
