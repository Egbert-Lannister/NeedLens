export type ProjectScenarioInput = {
  title?: string | null;
  ideaDescription?: string | null;
  targetUsers?: string | null;
  problemStatement?: string | null;
  currentAlternatives?: string | null;
  keyQuestions?: string | null;
};

const MAINTAINER_SCENARIO_PATTERNS = [
  /\bgithub issues?\b/i,
  /\bmaintainer/i,
  /\bissue triage\b/i,
  /\broadmap\b/i,
  /\bdeveloper tool/i,
  /\bdev-?tool/i,
  /\bopen source\b/i,
  /\boss\b/i,
  /\bfeature requests?\b/i,
  /\bbug reports?\b/i,
  /\bsupport requests?\b/i,
  /\benhancement/i,
  /\brepo(sitory|s)?\b/i,
  /开源/i,
  /维护者/i,
  /议题分类/i,
  /issue 分类/i,
  /路线图/i,
  /开发者工具/i,
  /功能请求/i,
  /缺陷/i,
  /仓库/i,
];

export function isMaintainerScenario(project: ProjectScenarioInput): boolean {
  const text = [
    project.title,
    project.ideaDescription,
    project.targetUsers,
    project.problemStatement,
    project.currentAlternatives,
    project.keyQuestions,
  ]
    .filter(Boolean)
    .join("\n");

  return MAINTAINER_SCENARIO_PATTERNS.some((pattern) => pattern.test(text));
}

export type HypothesisItemShape = {
  hypothesis: string;
  why_it_matters?: string;
  validation_method?: string;
  risk_level?: string;
  related_questions?: string[];
};

export function getGenericHypothesesFallback(): HypothesisItemShape[] {
  return [
    {
      hypothesis: "Target users experience this problem frequently (not just curiosity).",
      why_it_matters: "Low frequency means weak retention and payment intent.",
      validation_method: "Ask how often they faced the problem in the last 30 days.",
      risk_level: "high",
      related_questions: ["How many times in the past month did you encounter this?"],
    },
    {
      hypothesis: "Current alternatives are insufficient for the target segment.",
      why_it_matters: "Strong incumbents reduce willingness to switch.",
      validation_method: "Ask what they use today and satisfaction level.",
      risk_level: "high",
      related_questions: ["What do you use today to solve this?"],
    },
    {
      hypothesis: "Users would pay for a meaningfully better solution.",
      why_it_matters: "Without payment intent, the product may not sustain.",
      validation_method: "Ask past spending and price sensitivity.",
      risk_level: "high",
      related_questions: ["Have you paid for a similar solution before?"],
    },
    {
      hypothesis: "The MVP can deliver value with a narrow feature set.",
      why_it_matters: "Scope creep kills early validation.",
      validation_method: "Ask which single outcome matters most.",
      risk_level: "medium",
      related_questions: ["If we could only fix one thing, what would it be?"],
    },
    {
      hypothesis: "Respondents match the intended target user profile.",
      why_it_matters: "Wrong audience invalidates conclusions.",
      validation_method: "Screen with role/background questions.",
      risk_level: "medium",
      related_questions: ["Which best describes your current situation?"],
    },
  ];
}

export function getMaintainerHypothesesFallback(): HypothesisItemShape[] {
  return [
    {
      hypothesis:
        "GitHub Issues and comments contain extractable real user pain — not just bot noise or one-off bugs.",
      why_it_matters:
        "If issues are mostly noise, AI triage and roadmap output will not be trustworthy.",
      validation_method:
        "Import issues/comments, sample top themes, and have a maintainer confirm pain vs noise.",
      risk_level: "high",
      related_questions: [
        "Which open issues reflect recurring user pain vs one-off bugs?",
        "GitHub Issues 中哪些主题反映真实痛点，而非偶发 bug 或 bot 噪音？",
      ],
    },
    {
      hypothesis:
        "Maintainers already rely on labels, GitHub Projects, Linear/Jira, Notion, spreadsheets, or manual triage — and the process is costly.",
      why_it_matters:
        "Existing workaround cost proves the triage/roadmap problem is real before building new surface area.",
      validation_method:
        "Extract alternative/workaround signals and confirm with 3–5 maintainers how they prioritize today.",
      risk_level: "high",
      related_questions: [
        "How do you triage and prioritize issues today?",
        "维护者目前如何手工 triage、打标签、整理 roadmap？",
      ],
    },
    {
      hypothesis:
        "Issues can be separated into bug, feature request, support request, roadmap signal, and noise with useful accuracy.",
      why_it_matters:
        "Misclassification would erode maintainer trust in AI-generated roadmaps and PRDs.",
      validation_method:
        "Manually review a sample of 20–30 issues against AI classifications and measure mismatch rate.",
      risk_level: "high",
      related_questions: [
        "Can you spot misclassified issues in the top clusters?",
        "AI 分类的 bug / feature / noise 是否与 maintainer 判断一致？",
      ],
    },
    {
      hypothesis:
        "AI-generated roadmap / PRD / patch_existing Cursor Prompt is more executable than manual issue synthesis.",
      why_it_matters:
        "The wedge only holds if output saves maintainer time and can drive a real small fix.",
      validation_method:
        "Generate PRD + Prompt, use Prompt for one small incremental task, and compare to manual workflow.",
      risk_level: "medium",
      related_questions: [
        "Would you use this PRD/Prompt for your next prioritization pass?",
        "生成的 PRD / Prompt 是否比手工整理 Issues 更可执行？",
      ],
    },
    {
      hypothesis:
        "Single-repo evidence may be biased; a second repo, maintainer interviews, or search corroboration is needed before strong conclusions.",
      why_it_matters:
        "One active dev-tool repo can overfit repo-specific bugs into a false universal demand signal.",
      validation_method:
        "Import a second repo, run 3–5 maintainer interviews, and treat search/URL signals as supporting only.",
      risk_level: "medium",
      related_questions: [
        "Does this pattern hold in a second repo or only here?",
        "单 repo 证据是否足够，还是需要第二 repo 或访谈补充？",
      ],
    },
  ];
}

export function getMaintainerEvidenceBoardNextStepsFallback(): string[] {
  return [
    "Interview 3–5 real maintainers to confirm triage pain and whether AI output matches their workflow.",
    "Import one more repo (or a different issue slice) to reduce single-repo bias before strong conclusions.",
    "Manually review the top 5 issue themes with a maintainer and confirm bug vs feature vs noise labels.",
    "Test whether the generated PRD / patch_existing Cursor Prompt can drive one real small fix — not a greenfield rebuild.",
    "Treat Tavily / URL / search signals as supporting corroboration only — not primary proof of demand.",
    "Avoid expanding product surface (new tabs, OAuth, billing, production deployment) before maintainer feedback.",
  ];
}

export function getGenericEvidenceBoardNextStepsFallback(): string[] {
  return [
    "Collect direct feedback from 5–10 target users before expanding scope.",
    "Validate the strongest pain themes with interviews or a short survey.",
    "Re-run the evidence board after adding stronger direct user signals.",
    "Keep MVP scope narrow until payment intent or repeat usage is observed.",
  ];
}
