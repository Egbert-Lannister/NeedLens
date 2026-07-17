# Product Requirements Document: Case 05 — Developer Maintainer Tool

## ⚠️ No Survey Analysis Mode

**This PRD has NO direct questionnaire or survey feedback.** All conclusions are based on:

- **147 GitHub records** across 2 repos (lazygit, bruno)
- **Search demand signals** (informational/learning stage — not transactional)
- **Alternative signal analysis** (manual workarounds, competitor comparisons)
- **Evidence board synthesis**

**Confidence is lowered.** Direct user interviews or surveys with maintainers of popular open-source projects are strongly recommended before major build decisions.

---

## 1. Background

### 1.1 Product Context

Need2Code already has:
- **GitHub import** — fetches issues/comments from a single repo
- **Evidence board** — stores and displays imported records
- **Discovery** — pattern detection and analysis
- **PRD generation** — synthesizes findings into structured documents
- **Prompt generation** — produces Cursor/Claude Code prompts

### 1.2 Incremental Scope

This PRD is **not** a greenfield Maintainer Tool product. It extends existing Need2Code capabilities to support **multi-repo GitHub evidence aggregation, cross-repo pattern analysis, and Issues-to-Roadmap PRD/Prompt output** for open-source maintainers.

---

## 2. Target Users

| User Persona | Description | Primary Need |
|---|---|---|
| **Open-Source Maintainer** | Maintains 1-5 popular repos (e.g., lazygit, bruno) | Automate issue triage, detect duplicates, prioritize bugs vs features |
| **Developer Tool Team Lead** | Manages a developer tool (API client, Git UI, etc.) | Synthesize community feedback into structured roadmaps |
| **Solo Maintainer** | Maintains a single repo with limited time | Reduce manual triage overhead, avoid burnout |

**Evidence:** 147 GitHub records across 2 repos show maintainers manually triaging issues, using workarounds (labels, scripts, copy-paste), and expressing frustration with missing features.

---

## 3. Core Problem

### 3.1 Problem Statement

Open-source maintainers face **information overload** from GitHub issues and comments. They must:

1. **Manually classify** each issue as bug, feature request, or noise
2. **Detect duplicates** across hundreds of issues
3. **Prioritize** fixes based on severity and user impact
4. **Synthesize** community feedback into a coherent roadmap
5. **Produce PRDs** and development prompts from raw feedback

Current workarounds (labels, GitHub Projects, Notion, Linear, custom scripts) are **manual, inconsistent, and time-consuming**.

### 3.2 Evidence Summary

**GitHub Records (147 total across 2 repos):**
- `jesseduffield/lazygit`: 70 records (21 issue bodies + 49 comments)
- `usebruno/bruno`: 77 records (24 issue bodies + 53 comments)

**Cross-Repo Common Patterns (MVP-relevant):**
1. **Feature request clustering / enhancement backlog** — users request similar features across repos (e.g., AI tool integration, JWT auth, export/import)
2. **Workflow friction / performance pain** — high CPU, UI freezes, large collection performance
3. **Switching / competitor comparison** — users compare tools unfavorably to alternatives (Postman, Voiden)

**Alternative Signals (Direct Support):**
- Manual triage using labels + GitHub Projects
- Manual memory + ad-hoc scripts for priority
- Manual summaries from Discord/Slack
- Notion/Linear/Jira/Excel for roadmap tracking
- Workarounds: pre-request scripts, custom commands, closing large collections

**Search Demand (Informational — not transactional):**
- "open source maintainer issue triage pain" — medium-high interest
- "GitHub issue roadmap workflow" — medium interest
- "developer tool feature request overload" — medium interest

---

## 4. MVP Goals

### 4.1 Primary Goals

1. **Multi-repo GitHub evidence aggregation** — import and analyze issues/comments from multiple repos simultaneously
2. **Cross-repo pattern detection** — identify shared themes (bugs, features, workflow friction) across repos
3. **Automated issue classification** — classify each record as bug, feature request, duplicate, or noise
4. **Priority scoring** — rank issues by severity (high/medium/low) based on evidence count, user sentiment, and cross-repo frequency
5. **Roadmap generation** — produce a structured MVP roadmap from classified issues
6. **PRD/Prompt output** — generate PRDs and development prompts from well-described feature requests

### 4.2 Secondary Goals

7. **Source attribution** — every classification and priority score must cite specific GitHub records
8. **Duplicate detection** — cluster related issues (e.g., multipart boundary, setNextRequest)
9. **Evidence board improvements** — support multi-repo view, cross-repo filtering, and pattern highlighting

---

## 5. User Stories

### Story 1: Multi-Repo Import
> As a maintainer of Bruno and lazygit, I want to import issues from both repos simultaneously so I can see cross-cutting patterns.

**Acceptance Criteria:**
- User can enter multiple GitHub repo URLs
- System imports issues and comments from all repos
- Records are tagged with source repo
- Total count displayed as "N records across M repos"

### Story 2: Automated Classification
> As a maintainer, I want each issue automatically classified as bug, feature request, or noise so I don't have to read every thread.

**Acceptance Criteria:**
- Classification accuracy ≥ 80% on test set
- Each classification cites supporting evidence (quotes, comments)
- User can override classification
- Confidence score displayed for each classification

### Story 3: Cross-Repo Pattern Detection
> As a maintainer, I want to see patterns that appear across multiple repos (e.g., "users want AI integration") so I can prioritize shared needs.

**Acceptance Criteria:**
- System detects themes present in ≥2 repos
- Patterns ranked by evidence count and severity
- Each pattern shows contributing records from each repo
- Repo-specific noise is filtered out

### Story 4: Priority Scoring
> As a maintainer, I want issues ranked by priority so I know what to fix first.

**Acceptance Criteria:**
- Priority score based on: severity (high/medium/low), evidence count, cross-repo frequency, user sentiment
- High-severity bugs (e.g., CLI crashes, data loss) scored highest
- Feature requests scored by demand evidence
- Duplicates grouped and scored as cluster

### Story 5: Roadmap Generation
> As a maintainer, I want a structured MVP roadmap generated from classified issues so I can share with contributors.

**Acceptance Criteria:**
- Roadmap includes: must-have (high-severity bugs + high-demand features), should-have, could-have, not-now
- Each item cites source records
- Roadmap exportable as Markdown
- User can edit and regenerate

### Story 6: PRD/Prompt Output
> As a maintainer, I want a PRD generated from well-described feature requests so I can hand off to developers.

**Acceptance Criteria:**
- PRD includes: background, target users, core problem, evidence summary, MVP goals, user stories, scope, acceptance criteria
- Prompt includes: context, task, constraints, examples
- Both cite source records

---

## 6. Scope

### 6.1 In Scope (Must-Have)

| Feature | Rationale | Evidence |
|---|---|---|
| Multi-repo GitHub import | Core to cross-repo analysis | 147 records across 2 repos |
| Automated issue classification (bug/feature/noise) | Reduces manual triage | Cross-repo pattern: feature request clustering |
| Cross-repo pattern detection | Identifies shared themes | Cross-repo common patterns (3 patterns) |
| Priority scoring (severity + evidence count) | Helps maintainers prioritize | High-severity bugs in both repos |
| Roadmap generation (must-have/should-have/could-have) | Direct output for maintainers | Alternative signals: manual roadmap tools |
| PRD generation from feature requests | Synthesizes community feedback | Feature requests in both repos |
| Source attribution for all outputs | Trust and verifiability | Required for maintainer confidence |
| Duplicate detection / clustering | Reduces overhead | Duplicate references in Bruno issues |
| Evidence board improvements (multi-repo view, filtering) | Incremental improvement | Existing Need2Code capability |

### 6.2 In Scope (Should-Have)

| Feature | Rationale |
|---|---|
| User sentiment analysis (positive/negative/frustrated) | Enhances priority scoring |
| Export to Markdown/JSON | Integration with existing workflows |
| Classification confidence scores | Transparency for maintainers |

### 6.3 Out of Scope (Not Now)

| Feature | Rationale |
|---|---|
| New OAuth / authentication system | Reuse existing Need2Code auth |
| Teams / collaboration features | Future iteration |
| Recurring monitoring / webhooks | Future iteration |
| Production deployment infrastructure | Future iteration |
| Linear/Jira replacement | Not core to MVP |
| Advanced scoring engine (ML model) | Use rule-based + LLM for MVP |
| New Maintainer Tab | Incremental — improve existing tabs |
| Repo-specific UI fixes (lazygit keybindings, Bruno multipart) | Adjacent signal — not universal |
| Single-bug reports (Windows antivirus, CLI dependency) | Weak reference — not roadmap driver |
| Search demand features (SEO, landing pages) | Marketing, not product |

---

## 7. Pages & Flows

### 7.1 New/Modified Pages

#### 7.1.1 Multi-Repo Import Page (Modified)
- **Current:** Single repo URL input
- **New:** Multiple repo URL input (comma-separated or list)
- **Fields:** Repo URLs, optional labels/filters
- **Validation:** Each URL must be valid GitHub repo
- **Display:** Progress bar per repo, total record count

#### 7.1.2 Cross-Repo Evidence Board (Modified)
- **Current:** Single repo evidence list
- **New:** Multi-repo view with repo filter
- **Features:**
  - Filter by repo, classification, severity
  - Cross-repo pattern highlights
  - Source attribution (repo + issue number)
  - Duplicate cluster view

#### 7.1.3 Roadmap Generator (New)
- **Input:** Selected repos, optional filters
- **Output:** Structured roadmap (must-have/should-have/could-have/not-now)
- **Features:**
  - Each item shows: title, classification, severity, evidence count, source records
  - User can reorder, edit, delete items
  - Export as Markdown

#### 7.1.4 PRD/Prompt Generator (Modified)
- **Current:** Single repo PRD
- **New:** Multi-repo PRD with cross-repo evidence
- **Features:**
  - Select feature request(s) as input
  - Generate PRD with cross-repo evidence
  - Generate Cursor/Claude Code prompt

### 7.2 User Flow

```
1. User enters multiple GitHub repo URLs
2. System imports issues + comments from all repos
3. System classifies each record (bug/feature/noise)
4. System detects cross-repo patterns
5. System scores priority (severity + evidence count)
6. System detects duplicates and clusters
7. User views cross-repo evidence board
8. User generates roadmap (auto or manual)
9. User generates PRD from feature requests
10. User exports roadmap/PRD as Markdown
```

---

## 8. Data Model Suggestions

### 8.1 New Models

```prisma
model RepoImport {
  id          String   @id @default(cuid())
  repoUrl     String
  repoName    String
  owner       String
  recordCount Int
  importedAt  DateTime @default(now())
  projectId   String
  project     Project  @relation(fields: [projectId], references: [id])
}

model CrossRepoPattern {
  id          String   @id @default(cuid())
  name        String
  category    String   // feature_request, workflow_friction, switching_signal
  evidenceCount Int
  severity    String   // high, medium, low
  description String
  repos       String[] // ["jesseduffield/lazygit", "usebruno/bruno"]
  projectId   String
  project     Project  @relation(fields: [projectId], references: [id])
}

model Roadmap {
  id          String   @id @default(cuid())
  projectId   String
  project     Project  @relation(fields: [projectId], references: [id])
  items       RoadmapItem[]
  generatedAt DateTime @default(now())
  version     Int      @default(1)
}

model RoadmapItem {
  id              String   @id @default(cuid())
  roadmapId       String
  roadmap         Roadmap  @relation(fields: [roadmapId], references: [id])
  title           String
  classification  String   // bug, feature, improvement
  priority        String   // must_have, should_have, could_have, not_now
  severity        String   // high, medium, low
  evidenceCount   Int
  sourceRecords   String[] // ["repo:issue#comment"]
  description     String
  order           Int
}
```

### 8.2 Modified Models

```prisma
// Add to existing EvidenceRecord
model EvidenceRecord {
  // ... existing fields
  repoName        String?  // source repo
  repoUrl         String?
  classification  String?  // bug, feature, noise
  severity        String?  // high, medium, low
  confidence      Float?   // 0-1
  isDuplicate     Boolean? @default(false)
  duplicateGroup  String?  // cluster ID
}
```

---

## 9. Non-Functional Requirements

### 9.1 Performance
- Import ≤ 1000 records from 3 repos within 60 seconds
- Classification ≤ 2 seconds per record
- Roadmap generation ≤ 10 seconds for 500 records
- Evidence board load ≤ 3 seconds for 1000 records

### 9.2 Accuracy
- Classification accuracy ≥ 80% on test set (lazygit + bruno issues)
- Duplicate detection precision ≥ 70%
- Priority scoring consistent with maintainer judgment (validate via survey)

### 9.3 Scalability
- Support up to 5 repos per project
- Support up to 2000 records per project
- Support up to 100 concurrent users

### 9.4 Security
- No new OAuth — reuse existing Need2Code auth
- GitHub API tokens stored securely
- No storage of user credentials

### 9.5 Reliability
- Graceful handling of GitHub API rate limits
- Retry logic for failed imports
- Error messages with actionable guidance

---

## 10. Acceptance Criteria

### 10.1 Must-Have

| ID | Criterion | Verification |
|---|---|---|
| AC-1 | User can import issues from 2+ repos simultaneously | Manual test with lazygit + bruno |
| AC-2 | Each record shows source repo and issue number | Evidence board view |
| AC-3 | System classifies records as bug/feature/noise with ≥80% accuracy | Test against labeled set |
| AC-4 | Cross-repo patterns detected and displayed | Pattern view shows ≥2 patterns |
| AC-5 | Priority scores calculated using severity + evidence count | Score formula documented |
| AC-6 | Duplicate records grouped and flagged | Cluster view shows groups |
| AC-7 | Roadmap generated with must-have/should-have/could-have/not-now | Export as Markdown |
| AC-8 | PRD generated from selected feature requests | PRD includes all required sections |
| AC-9 | All outputs cite specific source records | Clickable links to GitHub |

### 10.2 Should-Have

| ID | Criterion | Verification |
|---|---|---|
| AC-10 | User sentiment analysis (positive/negative/frustrated) | Sentiment labels on records |
| AC-11 | Export to Markdown and JSON | Export buttons functional |
| AC-12 | Classification confidence scores displayed | Confidence % on each record |

---

## 11. Future Iterations

### 11.1 Post-MVP (Next 3 Months)

1. **User feedback loop** — allow maintainers to correct classifications and improve accuracy
2. **GitLab/Gitea support** — expand beyond GitHub
3. **Webhook integration** — auto-import new issues
4. **Linear/Jira export** — push roadmap to existing tools
5. **Advanced scoring** — ML model for priority prediction

### 11.2 Post-MVP (6+ Months)

1. **Teams collaboration** — shared evidence boards and roadmaps
2. **Recurring monitoring** — weekly/daily auto-analysis
3. **Maintainer dashboard** — overview of all managed repos
4. **Community sentiment trends** — track sentiment over time
5. **PR draft generation** — generate fix PRs for high-severity bugs

---

## 12. Risks & Mitigations

| Risk | Impact | Mitigation |
|---|---|---|
| Users satisfied with manual workflows | Low adoption | Target maintainers of popular repos (Bruno, lazygit) as early adopters |
| Misclassification erodes trust | Low retention | Show confidence scores, allow overrides, cite sources |
| Performance with 1000+ issues | Slow experience | Optimize import, use pagination, show progress |
| Integration expectations (Linear, Jira) | Feature gaps | Clearly communicate MVP scope, plan integrations for future |
| Search demand is informational, not transactional | Low payment intent | Focus on GitHub evidence, not search demand; validate via survey |

---

## 13. Conclusion

The evidence strongly validates an **AI-powered issue triage and roadmap tool** for open-source maintainers. The MVP should:

1. **Extend existing Need2Code** capabilities (GitHub import, evidence board, PRD generation)
2. **Add multi-repo support** for cross-repo pattern analysis
3. **Automate classification** (bug/feature/noise) with source attribution
4. **Generate structured roadmaps** and PRDs from community feedback
5. **Target maintainers** of popular repos (Bruno, lazygit) as early adopters

**Next Steps:**
1. Conduct direct user interviews with 5-10 maintainers of popular open-source projects
2. Build MVP prototype with lazygit + bruno as test repos
3. Validate classification accuracy against labeled test set
4. Iterate based on early adopter feedback before expanding scope
