/**
 * Real Need2Code file tree for patch_existing coding prompts.
 * Keep in sync with the repo — do NOT invent paths like src/app/(dashboard)/.
 */
export const NEED2CODE_EXISTING_FILE_TREE = `
src/app/
  page.tsx                          # landing
  layout.tsx
  login/page.tsx
  signup/page.tsx
  dashboard/page.tsx
  projects/new/page.tsx
  projects/[projectId]/page.tsx
  s/[publicId]/page.tsx             # H5 survey
  s/[publicId]/thanks/page.tsx
  api/auth/[...nextauth]/route.ts
  api/auth/signup/route.ts
  api/projects/route.ts
  api/projects/[projectId]/route.ts
  api/projects/[projectId]/evidence-board/route.ts
  api/projects/[projectId]/evidence-board/summarize/route.ts
  api/projects/[projectId]/discovery/route.ts
  api/projects/[projectId]/discovery/extract/route.ts
  api/projects/[projectId]/discovery/github/route.ts
  api/projects/[projectId]/discovery/extract-alternatives/route.ts
  api/projects/[projectId]/discovery/search/route.ts
  api/projects/[projectId]/discovery/analyze-search-demand/route.ts
  api/projects/[projectId]/discovery/generate-keywords/route.ts
  api/projects/[projectId]/discovery/sources/route.ts
  api/projects/[projectId]/discovery/sources/[sourceId]/route.ts
  api/projects/[projectId]/discovery/queries/[queryId]/route.ts
  api/projects/[projectId]/public-signals/route.ts
  api/projects/[projectId]/public-signals/analyze/route.ts
  api/ai/generate-prd/route.ts
  api/ai/generate-coding-prompt/route.ts
  api/ai/analyze-responses/route.ts
  api/ai/generate-hypotheses/route.ts
  api/ai/generate-survey/route.ts
src/components/
  project-workspace.tsx             # main workspace tabs
  discovery/MarketSignalDiscoveryPanel.tsx
  signals/EvidenceBoardPanel.tsx
  signals/PublicSignalPanel.tsx
  site-header.tsx
  locale-provider.tsx
src/lib/
  ai/prompts.ts
  ai/client.ts
  ai/codebase-context.ts
  discovery/url-extractor.ts
  discovery/github-provider.ts
  discovery/alternative-extractor.ts
  signals/context.ts
  signals/relevance.ts
  signals/prd-inputs.ts
  signals/public-analysis.ts
  db.ts
  auth-options.ts
prisma/schema.prisma
`.trim();

export const FORBIDDEN_INVENTED_PATHS = [
  "src/app/(dashboard)/",
  "src/app/(auth)/",
  "src/lib/actions/",
  "src/lib/db/schema.prisma",
  "src/lib/validations/",
  "tRPC",
  "trpc",
  "Puppeteer",
  "Playwright",
];

export function buildPatchExistingPromptHeader(developmentMode: "greenfield" | "patch_existing") {
  if (developmentMode !== "patch_existing") {
    return `development_mode: greenfield\n\n`;
  }
  return `development_mode: patch_existing
This is an existing codebase. Do NOT rebuild the app.

Before proposing any file changes, inspect the real file tree below. Do not invent directories.

`;
}

export function buildPatchExistingPromptFooter(developmentMode: "greenfield" | "patch_existing") {
  if (developmentMode !== "patch_existing") return "";
  return `

## Mandatory output sections (use these exact headings)

### 1. Existing files to inspect
List real paths from the file tree above that Codex/Cursor must read first.

### 2. Files to modify
Only paths that exist in the file tree, or explicitly note "find existing equivalent" if unsure.
Never use: ${FORBIDDEN_INVENTED_PATHS.slice(0, 5).join(", ")}.

### 3. APIs to add/change
Under src/app/api/... only.

### 4. Acceptance criteria
Testable checks for this iteration only.

### 5. Regression checks
Verify v0.1 questionnaire, v0.2 public signals/evidence board, v0.3 discovery flows still work.`;
}

const PATCH_EXISTING_OPENING = `development_mode: patch_existing
This is an existing codebase. Do NOT rebuild the app.`;

const INVENTED_PATH_REPLACEMENTS: [RegExp, string][] = [
  [/src\/app\/\(dashboard\)\/?[^\s\n`'"]*/g, "src/app/dashboard/ (find existing equivalent — see file tree)"],
  [/src\/app\/\(auth\)\/?[^\s\n`'"]*/g, "src/app/login/ or src/app/signup/ (find existing equivalent — see file tree)"],
  [/src\/lib\/actions\/[^\s\n`'"]*/g, "find existing equivalent under src/app/api/"],
  [/src\/lib\/validations\/[^\s\n`'"]*/g, "find existing equivalent under src/lib/"],
  [/src\/lib\/db\/schema\.prisma/g, "prisma/schema.prisma"],
];

function sanitizeInventedPaths(text: string): string {
  return INVENTED_PATH_REPLACEMENTS.reduce(
    (acc, [pattern, replacement]) => acc.replace(pattern, replacement),
    text
  );
}

export function normalizePatchExistingPrompt(body: string): string {
  let text = sanitizeInventedPaths(body.trim());

  if (!text.startsWith("development_mode: patch_existing")) {
    text = buildPatchExistingPromptHeader("patch_existing") + text;
  } else if (!text.includes("Do NOT rebuild the app")) {
    text = text.replace(
      /^development_mode: patch_existing\s*\n?/,
      `${PATCH_EXISTING_OPENING}\n\n`
    );
  }

  if (
    !text.includes("Existing file tree") &&
    !text.includes("src/app/page.tsx")
  ) {
    const insertAfter =
      /(This is an existing codebase\. Do NOT rebuild the app\.\n\n)/;
    const treeBlock = `## Existing file tree (authoritative — do not invent paths)\n\n${NEED2CODE_EXISTING_FILE_TREE}\n\n`;
    if (insertAfter.test(text)) {
      text = text.replace(insertAfter, `$1${treeBlock}`);
    } else {
      text = `${PATCH_EXISTING_OPENING}\n\n${treeBlock}${text}`;
    }
  }

  if (!text.includes("### 1. Existing files to inspect")) {
    text += buildPatchExistingPromptFooter("patch_existing");
  }

  return text;
}

export function buildPatchExistingCodingPromptFallback(prd: string): string {
  return `${buildPatchExistingPromptHeader("patch_existing")}## Existing file tree (authoritative — do not invent paths)

${NEED2CODE_EXISTING_FILE_TREE}

## Goal of this iteration
Implement PRD scope as a minimal patch to the existing Need2Code codebase.

### 1. Existing files to inspect
- src/components/project-workspace.tsx
- src/app/api/ai/generate-coding-prompt/route.ts
- src/lib/ai/prompts.ts
- src/lib/ai/client.ts

### 2. Files to modify
Use find existing equivalent for PRD-specific UI under src/components/ and src/app/.

### 3. APIs to add/change
Extend existing routes under src/app/api/projects/[projectId]/ or src/app/api/ai/ only.

### 4. Acceptance criteria
- Changes match PRD MVP scope only
- npx next build passes
- No Puppeteer, Playwright, or scraping dependencies

### 5. Regression checks
- v0.1 questionnaire and H5 survey flow still work
- v0.2 evidence board and public signals still work
- v0.3 discovery import and PRD/prompt generation still work

## Do-not-build / do-not-refactor
- No Puppeteer / Playwright / Selenium
- No web scraping, login bypass, or captcha evasion
- No unrelated dependencies
- Do NOT rebuild the app

## PRD
${prd}
`;
}
