"""Question-specific evidence selection for newly approved reading profiles.

Use only the frozen plan, eligible original windows and prior review outcomes.
The features are relevance hints, not a basis for a finding or source access.
"""

import re
from collections import defaultdict
from dataclasses import dataclass, replace
from urllib.parse import urlsplit

from need2code.sources.search_priority import _GENERIC, _GUIDE, _SOURCE, _STEP

from . import passage_focus, process_evidence, scenario_fit, search_quality
from .reading_priority import _CONTRAST, _URL, _normalize, _terms

# A sample of how to write a record is useful when the question is about
# those examples. It is not an observed event just because it uses the nouns.
_EXAMPLE = re.compile(
    r"范文|简历|模板下载|写作示例|写作技巧|应聘指南|模拟试题|代写|仿写|"
    r"\b(?:resum[eé]s?|résumés?|curriculum vitae|cover letters?|writing samples?|"
    r"sample essays?|practice exams?|downloadable templates?)\b"
)
_SIMULATION = re.compile(
    r"假设演练|纯属虚构|虚构案例|模拟样本|假想情境|"
    r"\b(?:hypothetical (?:example|scenario)|fictional (?:example|case)|mock data)\b"
)
_BOILERPLATE = re.compile(
    r"更多文章|相关推荐|上一篇|下一篇|版权声明|点击下载|联系我们|"
    r"\b(?:related articles|read more|all rights reserved|contact us)\b"
)
_EDITORIAL = re.compile(
    r"可能是商业推广|付费推广|广告推广|\bsponsored (?:post|content)\b"
)
_WEAK = _terms(
    "使用 进行 人员 需要 主要 确认 建议 依据 真实 合成 实际 记录 数据 市场 "
    "market use using people their results help advice information example"
)
_BROAD = _terms(
    "系统 管理 人员 工作 业务 软件 组织 企业 服务 platform software system team business company service"
)
_COMPARISON = re.compile(
    r"对照|对比|基线|前后|同比|未改善|未下降|没有降低|降至|升至|"
    r"\b(?:versus|compared|baseline|unchanged|increase[ds]?|decrease[ds]?|reduced|control group)\b"
)
_AUDIENCE_SCOPE = re.compile(
    r"适用于|适用范围|适用人群|适用角色|面向|"
    r"\b(?:intended for|designed for|applies to|target audience|audience)\b"
)
_LIMIT = re.compile(
    r"不包括|不包含|不计入|不允许|不支持|仅支持|仅适用|无法|不能|不得|禁止|仅限|"
    r"\b(?:excludes?|does not include|not available|only available|not supported|"
    r"unsupported|cannot|must not|only if)\b"
)


def _topic(value):
    return _terms(_GENERIC.sub(" ", _normalize(value))) - _WEAK


def _directory(text):
    """Recognize lists of linked articles without an explanatory body."""
    lines = [v.strip() for v in text.splitlines() if v.strip()]
    links = sum(bool(re.fullmatch(r"\[[^\]]+\]\([^)]+\)", v)) for v in lines)
    return (
        links >= 4
        and links * 4 >= len(lines)
        and max(map(len, lines), default=0) < 130
        and not any(len(v) >= 60 and not v.startswith("[") for v in lines)
    )


def _windows(text, preserve_lines=False):
    # Keep the boundary between unrelated sections of a long document.
    clean = re.sub(r"\[[^\]\n]{1,150}\]\([^)\n]+\)", " ", _normalize(text))
    lines = [s for s in _URL.sub(" ", clean).splitlines() if not _BOILERPLATE.search(s)]
    body = ("\n" if preserve_lines else " ").join(lines)
    for start in range(0, len(body), 128):
        passage = body[start : start + 256]
        yield passage, _topic(passage)


def _task_terms(tasks, key):
    """Keep each approved pivot separate, including the issuer if supplied."""
    for task in tasks:
        if key not in task.get("hypothesisIds", []):
            continue
        pivot = task.get("searchPivot") or {}
        issuer = _topic(pivot.get("publisher") or "") - _BROAD
        focus = _normalize(pivot.get("focus") or "")
        parts = focus.split()
        if len(parts) == 1:
            parts = [p for p in _normalize(task.get("query", "")).split() if p in focus]
        groups = {frozenset(_topic(part) - issuer - _BROAD) for part in parts} - {
            frozenset()
        }
        if len(groups) >= 2:
            yield issuer, groups


def _task_manual(item, title, passage, terms, pivots, manual):
    """A product Q&A may omit the team or market that uses the feature."""
    if not pivots or "documented_control" not in scenario_fit.practices(
        passage, title, True, True
    ):
        return False
    host, _ = search_quality._location(item)
    if not host:
        return False
    headings = _topic(title)
    for issuer, groups in pivots:
        named = bool(issuer & (headings | _topic(host)))
        path = urlsplit(item["url"]).path.casefold()
        if not (manual or named and re.search(r"/(?:kb|faq|docs?|help)/", path)):
            continue
        hits = [g for g in groups if g <= terms]
        if any(a <= headings and a.isdisjoint(b) for a in hits for b in hits):
            return True
    return False


def _local_subject(windows, setting, pivots):
    """Do not let a feature list borrow its population from a different row."""
    return any(
        setting & terms and scenario_fit.local_facets(pivots, terms, setting)[0]
        for passage, _ in windows
        for line in passage.splitlines()
        if (terms := _topic(line))
    )


def _publisher_steps(host, headings, windows, pivots, setting, goal):
    """Find instructions under a publisher's own name, including editorial URLs.

    A guide can use a more specific audience name and describe the object
    with a different status. Require a complete task facet in its title,
    a separate object shared with the objective, and the same combination
    near a concrete check. A link or domain alone is never evidence.
    """
    if not host or not pivots:
        return set()
    label = host.split(".")[-2]
    if len(label) < 4 or not any(label in terms for _, terms in windows):
        return set()
    matches = set()
    for _, groups in pivots:
        for facet in groups:
            if not facet - setting or not facet <= headings:
                continue
            objects = (
                (set().union(*groups) & headings & goal) - facet - setting - _BROAD
            )
            if not objects:
                continue
            for passage, terms in windows:
                if not (facet <= terms and objects & terms):
                    continue
                if any(
                    _topic(line) & objects
                    and (
                        scenario_fit.checks_open_work(line)
                        or scenario_fit.constrained_action(line)
                    )
                    for line in re.split(r"[。！？!?;；\n]|\.\s", passage)
                ):
                    matches.add(passage)
    return matches


def _linked_setting(sentences, setting, pivots, goal, headings, manual):
    """A passing mention in an unrelated tip does not scope a manual."""
    for line in sentences:
        terms = _topic(line)
        if not setting & terms:
            continue
        if manual and (
            _AUDIENCE_SCOPE.search(line)
            or terms & (goal - setting)
            and search_quality._ACTION.search(line)
        ):
            return True
        if scenario_fit.local_facets(pivots, terms, setting)[0]:
            return True
        detail = terms & (goal - setting)
        if detail & headings or detail and _CONTRAST.search(line):
            return True
    return False


def _process_targets(tasks, key, setting, topic, source, market):
    """Index complete planned operations, scoped to a single question."""
    targets = {}
    for task in tasks:
        if (
            key not in task.get("hypothesisIds", [])
            or market is not None
            and (
                task.get("sourceId", source) != source
                or task.get("language", market["language"]) != market["language"]
                or _normalize(task.get("region") or "").strip()
                != _normalize(market.get("region") or "").strip()
            )
        ):
            continue
        pivot = task.get("searchPivot") or {}
        publisher = _topic(pivot.get("publisher") or "")
        for word in _normalize(pivot.get("focus") or task.get("query", "")).split():
            terms = _topic(word) - setting - publisher - _BROAD
            if not terms or not (pivot.get("focus") or terms & topic):
                continue
            targets[word] = word
            # Shortened Chinese compounds can lose an internal character.
            # Keep both ends, require the *same* contiguous form in the
            # title and instruction, and never discard a negation.
            if re.fullmatch(r"[\u3400-\u9fff]{4,12}", word):
                for index in range(1, len(word) - 1):
                    if word[index] not in "不非未勿禁无仅已反":
                        targets.setdefault(word[:index] + word[index + 1 :], word)
    return targets


def _process_steps(passage, targets, setting, headings, record_context):
    """A scoped manual can explain a procedure without measuring its impact."""
    if not targets or scenario_fit.list_entries(passage):
        return frozenset()
    steps = set()
    scoped = bool(setting & headings)
    local_check = False
    for line in passage_focus._SENTENCE.split(passage):
        terms = _topic(line)
        check = scenario_fit._CHECK.search(line)
        command = _STEP.search(line) or scenario_fit._INSTRUCTION.search(line)
        limit = _LIMIT.search(line)
        if setting & terms and _AUDIENCE_SCOPE.search(line):
            scoped = True
        if setting & terms and check:
            local_check = True
        for phrase, target in targets.items():
            if phrase not in line or not _topic(phrase) <= terms:
                continue
            if setting & terms and (check or command or limit):
                scoped = True
            if check:
                steps.add((target, "check"))
            if command:
                steps.add((target, "step"))
            if limit or (check or command) and scenario_fit._BOUNDARY.search(line):
                steps.add((target, "limit"))
            # The issuer can specify how a record is counted without naming
            # the operator's industry. Require the full planned heading in
            # the original line alongside the record and its scope.
            if (
                record_context
                and phrase == target
                and (bounds := process_evidence.record_boundaries(line))
            ):
                steps.update((target, kind) for kind in bounds)
                scoped = scoped or passage.count(phrase) >= 2
    # A check in a different sentence only qualifies a repeated topic
    # within this window. A stray audience name or footer cannot do so.
    if local_check and any(passage.count(phrase) >= 2 for phrase in targets):
        scoped = True
    return frozenset(steps) if scoped else frozenset()


@dataclass(frozen=True, slots=True)
class _Fit:
    terms: frozenset
    quality: int
    kind: str
    challenge: bool
    skip: str = ""
    practices: frozenset = frozenset()
    detail: int = 0
    process: frozenset[tuple[str, str]] = frozenset()


_REFERENCE_ONLY = re.compile(
    r"对照(?:本|此|该|下列|相关)?(?:手册|说明书|清单|规范|流程|表格)|"
    r"\b(?:consult|refer to) (?:the )?(?:manual|checklist)\b"
)
_SLOGAN = re.compile(r"不再是[^。！？!?；;]{1,24}而是")


def _weak_discussion(item, text):
    """A community checklist is a fallback, not a new observation by default."""
    location = urlsplit(item.get("url") or "")
    if not re.search(
        r"(?:^|[./])(?:forum|community|posts?|discussions?)(?:[./]|$)|"
        r"(?:^|[/])users?/",
        (location.hostname or "") + location.path.casefold(),
    ):
        return False
    return not any(
        flag.search(text)
        for flag in (
            search_quality._STUDY,
            search_quality._ACCOUNT,
            _COMPARISON,
            _LIMIT,
            scenario_fit._BOUNDARY,
            process_evidence._VISIBILITY,
        )
    )


class FocusedReading:
    rule = (
        "Prioritize local matches to the approved audience, event and question. "
        "After each independent review, revisit unfilled facets, direct accounts, "
        "measurements and contrary evidence. Defer redundant background."
    )

    def __init__(
        self,
        plan,
        materials,
        units,
        features,
        *,
        contextual=False,
        task_context=False,
        chain_context=False,
        operation_context=False,
        passage_context=False,
        distinct_background=False,
        evidence_gaps=False,
        process_context=False,
        record_context=False,
        scene_priority=False,
        filter_repetition=False,
        separate_setting=True,
        require_local_subject=True,
        preserve_subject=True,
    ):
        objective = _normalize(plan["objective"]).split("?", 1)[0]
        self.contextual = contextual
        self.task_context = task_context
        self.chain_context = chain_context
        self.operation_context = operation_context
        self.passage_context = passage_context
        self.evidence_gaps = evidence_gaps
        self.process_context = process_context
        self.record_context = record_context
        self.goal = _topic(objective)
        self.audience = _topic(plan.get("targetUsers", ""))
        self.questions = {}
        self.facets = {}
        tasks = plan.get("tasks", [])
        self.pivots = {}
        for h in plan["hypotheses"]:
            key = h["id"]
            self.pivots[key] = list(_task_terms(tasks, key)) if task_context else []
            self.questions[key] = _topic(h["question"])
            self.facets[key] = _topic(
                " ".join(
                    t.get("searchPivot", {}).get("focus", "")
                    for t in tasks
                    if key in t.get("hypothesisIds", [])
                )
            )
        # Don't infer a population from an arbitrary word in a long audience
        # description. Prefer actors and settings also named in public queries.
        self.setting = self.audience & (
            self.goal
            | _topic(" ".join(t.get("query", "") for t in tasks))
            | set().union(*self.questions.values())
        )
        self.setting = self.setting - _BROAD
        self.separate_setting = separate_setting
        self.require_local_subject = require_local_subject
        self.actors = self.audience
        if separate_setting:
            # A name for an event can be embedded in the audience phrase.
            # It is shared across industries and cannot identify the audience
            # when the plan also provides a more specific actor or setting.
            event_words = set().union(*self.facets.values())
            self.actors = self.audience - (_BROAD | event_words)
            distinctive = self.setting - event_words
            if distinctive:
                self.setting = distinctive
        if require_local_subject:
            # A two-character overlap spanning a grammatical boundary can
            # otherwise be the sole population match in a Chinese document.
            meaningful = {
                term
                for term in self.setting
                if not re.search(r"[的了和与及或是]", term)
            }
            self.setting = meaningful or self.setting
        # A pivot can repeat the subject of the research verbatim. Treat
        # that as an alternative setting only with corroboration in the
        # title and the same local passage, never a document-wide fallback.
        self.subjects = set()
        if preserve_subject:
            self.subjects = (self.audience & self.goal) - (_BROAD | self.setting)
        if contextual:
            self.actors = scenario_fit.specific_actors(self.actors)
            self.subjects = scenario_fit.specific_actors(self.subjects)
            self.setting = scenario_fit.specific_actors(self.setting) or self.setting
        if task_context:
            # Prefer an explicit audience term over fragments spanning two
            # words in an unsegmented question. Keep the old fallback when
            # the approved searches name no population.
            words = {
                word
                for task in tasks
                for word in _normalize(task.get("query", "")).split()
            }
            named = words & self.setting & self.goal
            if operation_context and not named:
                named = scenario_fit.restore_setting(
                    words, self.setting, self.goal, self.subjects
                )
                self.actors = self.actors | named
                self.subjects = self.subjects - named
            self.setting = named or self.setting
        self.targets: dict[tuple, dict] = {}
        self.checked_steps = defaultdict(set)
        self.record_priority: dict[str, int] = {}
        self.filter_repetition = filter_repetition
        self.discussion_fallbacks: set[str] = set()
        self.reviewed_records: set[str] = set()
        self.record_topics: dict[str, set] = {}
        self.documented_topics: dict[str, set] = defaultdict(set)
        self.practices = defaultdict(set)
        self.background_only = set()
        self.wants_examples = bool(
            _EXAMPLE.search(objective) or _SIMULATION.search(objective)
        )
        original = {m["id"]: m for m in materials}
        by_key = {r.key: r for r in features}
        self.fit = {}
        self.skipped = {}
        self.addressed = defaultdict(set)
        self.kinds = defaultdict(set)
        self.project_misses = defaultdict(int)
        self.directional = set()
        self.seen = set()
        self.read = set()
        # Keep only one original's windows across its eligible scopes.
        current = None
        cache: dict[int, tuple[str, list[tuple[str, set[str]]]]] = {}
        for unit in units:
            row = by_key.get(unit["key"])
            if not row:
                self.skipped[unit["key"]] = "no_local_match"
                continue
            if current != row.evidence:
                cache.clear()
                current = row.evidence
            location = unit["start"]
            if location not in cache:
                text = "".join(p["quote"] for p in unit["passages"])
                cache[location] = (text, list(_windows(text, passage_context)))
            item = original[row.evidence]
            targets = {}
            if process_context and not row.project:
                key = unit["hypothesis"]["id"]
                scope = (row.scope, item["sourceId"])
                if scope not in self.targets:
                    self.targets[scope] = _process_targets(
                        tasks,
                        key,
                        self.setting,
                        self.goal | self.questions[key],
                        item["sourceId"],
                        unit["market"] if record_context else None,
                    )
                targets = self.targets[scope]
            fit = self._fit(item, row, unit["hypothesis"], *cache[location], targets)
            if passage_context and not row.project and not fit.skip:
                if (
                    record_context
                    and not fit.process
                    and fit.kind in {"procedure", "context"}
                    and process_evidence.configuration(
                        item, cache[location][1], self.setting, targets
                    )
                ):
                    fit = replace(
                        fit, practices=fit.practices | {"record_configuration"}
                    )
                detail = max(passage_focus.ranked(plan, unit).values(), default=0)
                if detail >= passage_focus.MIN_DETAIL:
                    # Reward the actual instruction, not a claim
                    # assembled from separate summaries or FAQ entries.
                    fit = replace(
                        fit,
                        detail=detail,
                        quality=fit.quality + 4 * detail,
                        practices=fit.practices | {"operational_record"},
                    )
            if (
                filter_repetition
                and not (fit.skip or row.direct or row.project or fit.challenge)
                and item.get("sourceId") == "web"
                and fit.kind == "context"
                and not fit.process
                and not (fit.practices - {"operational_record"})
                and _weak_discussion(item, cache[location][0])
            ):
                self.discussion_fallbacks.add(row.key)
            self.fit[row.key] = fit
            if (
                scene_priority
                and not (row.project or row.direct or fit.skip)
                and item.get("sourceId") == "web"
                and fit.kind in {"procedure", "context"}
            ):
                self._record_fit(
                    row, item, fit, unit["hypothesis"]["id"], cache[location][1]
                )
            if (
                distinct_background
                and not (row.project or row.direct or row.counter or fit.skip)
                and fit.kind in {"procedure", "context"}
                and not fit.practices
                and len(unit["passages"]) > 1
                and self._weak_background(item, unit, cache[location][1])
            ):
                self.background_only.add(row.key)

    def _record_fit(self, row, item, fit, question, windows):
        """Prefer a matching operational record over a generic walkthrough.

        Count only complete facets from the same passage. A domain or title
        alone cannot establish what the document covers.
        """
        title = _normalize(item.get("title") or "")
        route = process_evidence.manual_route(item, title)
        pivots = self.pivots[question]
        topics, local = set(), False
        for line, terms in windows:
            # The strongest window can be generic even when a different
            # paragraph adds an observation or a concrete action.
            if not route and (
                search_quality._STUDY.search(line)
                or search_quality._ACCOUNT.search(line)
                or search_quality._ACTION.search(line)
                or _CONTRAST.search(line)
                or scenario_fit.constrained_action(line)
            ):
                return
            matched, paired = scenario_fit.local_facets(pivots, terms, self.setting)
            if not matched:
                continue
            if route and not (
                search_quality._ACTION.search(line)
                or process_evidence.record_boundaries(line)
                or scenario_fit.constrained_action(line)
            ):
                continue
            topics.update(matched)
            if terms & self.setting or paired and not self.setting:
                local = True
        if not topics:
            return
        if route:
            self.record_priority[row.key] = 2 if local else 1
        if local:
            self.record_topics[row.key] = topics

    def _weak_background(self, item, unit, windows):
        """Don't let isolated topic fragments reopen a covered background lane."""
        pivots = self.pivots[unit["hypothesis"]["id"]]
        if not pivots:
            return False
        title = _normalize(item.get("title") or "")
        host, reference = search_quality._location(item)
        if _GUIDE.search(title) or (
            host and reference and search_quality.issuer_page(item, title)
        ):
            return False
        # Keep sources with a new primary record or an outcome signal even if
        # the strongest lexical match happens to be in their introduction.
        for passage, _ in windows:
            if (
                search_quality._ACCOUNT.search(passage)
                or search_quality._STUDY.search(passage)
                or _COMPARISON.search(passage)
                and re.search(r"\d", passage)
                or any(
                    scenario_fit.local_facets(pivots, _topic(line), self.setting)[1]
                    for line in re.split(r"[。！？!?;；\n]|\.\s", passage)
                )
            ):
                return False
        return True

    def _fit(self, item, row, hypothesis, text, windows, approved_targets):
        if row.project:
            return _Fit(frozenset(), row.score, "project", row.counter)
        question = self.questions[hypothesis["id"]]
        cues = self.facets[hypothesis["id"]]
        title = _normalize(item.get("title", "") or "")
        if (
            not self.wants_examples
            and not (
                _EXAMPLE.search(_normalize(hypothesis["question"]))
                or _SIMULATION.search(_normalize(hypothesis["question"]))
            )
            and (
                _EXAMPLE.search(title)
                or _SIMULATION.search(_normalize(text))
                or _EDITORIAL.search(_normalize(text[:900]))
            )
        ):
            return _Fit(frozenset(), 0, "", False, "illustration_only")
        if self.separate_setting and _directory(text):
            return _Fit(frozenset(), 0, "", False, "navigation_only")
        headings = _topic(title)
        topic = question | self.goal | cues
        guide = bool(_GUIDE.search(title) or _SOURCE.search(title))
        host, reference = search_quality._location(item)
        manual = search_quality.document_site(item, reference)
        pivots = self.pivots[hypothesis["id"]]
        targets = {}
        if approved_targets and (
            process_evidence.manual_route(item, title)
            if self.record_context
            else manual and search_quality.issuer_page(item, title)
        ):
            targets = {
                phrase: target
                for phrase, target in approved_targets.items()
                if phrase in title and _topic(phrase) <= headings
            }
        product = ""
        scoped_title = False
        if self.operation_context and pivots:
            product = scenario_fit.product_label(
                host, headings, windows, pivots, self.setting
            )
            scoped_title = bool(
                self.setting & headings
                and scenario_fit.local_facets(pivots, headings, self.setting)[0]
            )
        body_terms = _topic(text)
        subject = self.subjects & headings
        in_domain = bool(self.setting & (headings | body_terms)) or bool(
            subject & body_terms
        )
        outside = (
            self.setting
            and not in_domain
            and not row.direct
            and not (manual and self.actors & body_terms)
        )
        publisher_steps = (
            _publisher_steps(host, headings, windows, pivots, self.setting, self.goal)
            if self.evidence_gaps and outside
            else set()
        )
        if outside and not pivots:
            return _Fit(frozenset(), 0, "", False, "outside_audience")
        best = _Fit(
            frozenset(),
            0,
            "",
            False,
            "outside_audience" if outside else "no_local_match",
        )
        for passage, terms in windows:
            hits = terms & topic
            if not hits:
                continue
            process = _process_steps(
                passage, targets, self.setting, headings, self.record_context
            )
            walkthrough = passage in publisher_steps or scenario_fit.product_step(
                product, passage, self.goal, pivots, self.setting
            )
            documented = (
                bool(process)
                or walkthrough
                or _task_manual(item, title, passage, terms, pivots, manual)
            )
            if outside and not documented:
                continue
            q = len(terms & question)
            g = len(terms & self.goal)
            c = len(terms & cues)
            actor = bool(self.audience & terms)
            setting = documented or bool(self.setting & (terms | headings))
            check_open = bool(
                scoped_title
                and self.setting & terms
                and terms & (self.goal - self.setting)
                and terms & (question - self.setting)
                and scenario_fit.checks_open_work(passage)
            )
            alternate = not setting and bool(subject & terms)
            if not setting and subject & terms:
                # A single shared activity is not a subject match. Require
                # both a second objective term in the title and multiple
                # independent terms beyond the audience in local body text.
                detail = self.goal - self.audience
                setting = (
                    bool(detail & headings)
                    and len(detail & terms) >= 2
                    and bool(question & terms)
                )
            if (
                self.require_local_subject
                and self.setting
                and not setting
                and not row.direct
            ):
                # A manual, publication or university domain can be helpful
                # without naming the target industry. In that case require
                # a subject match and a relevant actor *in this passage*.
                # Generic job titles elsewhere in a long page do not count.
                subjects = self.goal & (question | cues)
                distinct = subjects - cues - self.setting
                if not (
                    self.actors & terms
                    and subjects
                    and (not distinct or terms & distinct)
                    and len(terms & subjects) >= min(2, len(subjects))
                ):
                    continue
            if len(hits) < min(2, len(topic)) and not (
                row.direct or len(question) == 1 or process
            ):
                continue
            # An event shared by unrelated industries is not enough. A
            # direct match to a specific question can stand without the actor.
            strong = q >= 3 and g >= 2
            if (
                self.setting
                and not setting
                and not (actor or strong or row.direct or manual and c >= 2)
            ):
                continue
            if (
                self.goal
                and not g
                and not (setting or actor or c >= 2 or q >= 3 or row.direct)
            ):
                continue
            sentences = re.split(
                r"[。！？!?;；\n]|\.\s"
                if self.passage_context
                else r"[。！？!?;；]|\.\s",
                passage,
            )
            study = any(
                _topic(line) & topic
                and (
                    search_quality._STUDY.search(line)
                    and re.search(r"\d", line)
                    or _COMPARISON.search(
                        _REFERENCE_ONLY.sub("", line)
                        if self.filter_repetition
                        else line
                    )
                    and len(re.findall(r"\d+(?:\.\d+)?", line)) >= 2
                )
                for line in sentences
            )
            # A duration for reviewing a manual is not a measured outcome.
            # Keep a scoped, timed check as a procedure when it has both
            # a concrete operation and an explicit reference to the record.
            scheduled_check = self.filter_repetition and any(
                _REFERENCE_ONLY.search(line)
                and re.search(r"复盘|检查|核对|复核|check|review", line)
                and re.search(r"\d+\s*(?:分钟|小时|天|minutes?|hours?|days?)", line)
                and len(_topic(line) & topic) >= 2
                and bool(self.setting & (terms | headings) or guide)
                for line in sentences
            )
            account = row.direct or bool(search_quality._ACCOUNT.search(passage))
            operational = (
                guide
                or manual
                or documented
                or check_open
                or scheduled_check
                or bool(_STEP.search(passage))
            )
            challenge = row.counter and any(
                _CONTRAST.search(
                    _SLOGAN.sub("", sentence) if self.filter_repetition else sentence
                )
                and len(_topic(sentence) & topic) >= min(2, len(topic))
                for sentence in sentences
            )
            aligned, paired = set(), False
            if self.chain_context and not (
                row.direct or study or account or scheduled_check
            ):
                if (
                    self.evidence_gaps
                    and pivots
                    and self.setting & terms
                    and not (self.setting & headings or documented)
                    and not _linked_setting(
                        sentences, self.setting, pivots, self.goal, headings, manual
                    )
                ):
                    if not best.quality:
                        best = replace(best, skip="outside_audience")
                    continue
                # A repeated subject can be the object of work done by two
                # different populations. Require a separate local actor for
                # this fallback, unless a task-specific manual qualified.
                if (
                    alternate
                    and self.setting
                    and not scenario_fit.subject_link(
                        passage,
                        subject,
                        self.actors - self.subjects - cues,
                        self.goal - self.audience - cues,
                        challenge,
                    )
                ):
                    if not best.quality:
                        best = replace(best, skip="outside_audience")
                    continue
                aligned, paired = scenario_fit.local_facets(pivots, terms, self.setting)
                if (
                    pivots
                    and not challenge
                    and not documented
                    and not check_open
                    and not aligned
                    and not (
                        len(
                            (question & terms & headings) - self.setting - self.audience
                        )
                        >= 2
                        or manual
                        and (question & terms & headings) - self.setting
                    )
                ):
                    # A shared population and isolated fragments from a
                    # planned task are weak grounds for background reading.
                    continue
                if (
                    pivots
                    and not challenge
                    and (entries := scenario_fit.list_entries(passage))
                    and not any(
                        scenario_fit.local_facets(pivots, _topic(entry), self.setting)[
                            1
                        ]
                        for entry in entries
                    )
                ):
                    continue
            kind = (
                "measurement"
                if study
                else "account"
                if account
                else "procedure"
                if operational
                else "context"
            )
            score = (
                4 * min(q, 6)
                + 5 * min(g, 5)
                + 3 * min(c, 4)
                + 9 * setting
                + 6 * actor
                + 3 * min(3, len(headings & hits))
                + 17 * study
                + 11 * account
                + 12 * operational
                + 8 * challenge
            )
            practices: frozenset[str] = frozenset()
            if self.contextual:
                # A guide can add a concrete control or recovery step after
                # all of its topic words have appeared in background prose.
                # Require local subject evidence as well as that detail.
                target = self.goal - self.setting
                local = bool(terms & self.setting or terms & self.actors)
                practices = scenario_fit.practices(
                    passage,
                    title,
                    manual or documented,
                    documented
                    or local
                    and bool(terms & target)
                    and q >= min(2, len(question)),
                )
                if scheduled_check:
                    practices = practices | {"scheduled_check"}
                if walkthrough:
                    practices = practices | {"documented_control"}
                if check_open:
                    practices = practices | {"pending_verification"}
                    score += 18
                score += 12 * bool(practices) + 8 * ("documented_control" in practices)
                score += 22 * documented
                if (
                    self.chain_context
                    and pivots
                    and not (study or account or challenge or row.direct)
                ):
                    if (
                        aligned
                        and setting
                        and (
                            scenario_fit.constrained_action(passage)
                            if not self.passage_context
                            else any(
                                scenario_fit.constrained_action(line)
                                and _topic(line) & aligned
                                for line in sentences
                            )
                        )
                    ):
                        practices = practices | {"operating_limit"}
                        score += 16
                    if paired:
                        score += 12
                    elif not (documented or aligned or check_open):
                        practices = frozenset()
                        score -= 18
            preferred = score > best.quality
            if self.process_context and (process or best.process):
                # Do not bury an account, measurement or challenge in a
                # guide just because a command has higher lexical coverage.
                preferred = (
                    bool(study or account or challenge),
                    bool(process),
                    score,
                ) > (
                    best.kind in {"measurement", "account"} or best.challenge,
                    bool(best.process),
                    best.quality,
                )
            if preferred:
                # For repeated background, only a distinct facet of the
                # objective or search mission counts as new information.
                novelty = hits
                if self.require_local_subject and kind == "context" and cues:
                    novelty = hits & (self.goal | cues)
                    if self.chain_context and pivots and not challenge:
                        novelty = aligned
                best = _Fit(
                    frozenset(novelty),
                    score,
                    kind,
                    challenge,
                    practices=practices,
                    process=process,
                )
        if (
            self.passage_context
            and self.setting
            and pivots
            and best.kind == "context"
            and not (best.challenge or best.practices)
            and not (self.setting & headings)
            and not scenario_fit.local_facets(pivots, headings, self.setting)[0]
            and not _local_subject(windows, self.setting, pivots)
        ):
            # A weak lead remains available while a question is unexplored.
            # Once earlier reviews yield only background, the existing
            # diminishing-returns rule should be able to defer it.
            best = replace(best, quality=best.quality // 3)
        return best

    def register_reply(self, key):
        # A sibling can locate an otherwise unranked reply. Do not credit
        # the sibling's terms, direction or practices to that reply.
        self.skipped.pop(key, None)
        self.fit[key] = _Fit(frozenset(), 0, "account", False)

    def review(self, row, roles):
        fit = self.fit[row["key"]]
        if (
            row["project"]
            and not row["score"]
            and not set(roles) & {"support", "oppose"}
        ):
            self.project_misses[row["scope"]] += 1
        self.seen.add(row["key"])
        self.read.add(row["evidenceId"])
        # Empty extraction does not satisfy any facet. A context-only read
        # limits more of the same background but never resolves the question.
        if set(roles) & {"support", "oppose"}:
            self.directional.add(row["scope"])
        if roles:
            if self.record_priority.get(row["key"]) or fit.process:
                self.reviewed_records.add(row["scope"])
            if self.record_priority.get(row["key"]) == 2:
                self.documented_topics[row["scope"]].update(
                    self.record_topics[row["key"]]
                )
            self.addressed[row["scope"]].update(fit.terms)
            self.kinds[row["scope"]].add((fit.kind, fit.challenge))
            self.practices[row["scope"]].update(fit.practices)
            self.checked_steps[row["scope"]].update(fit.process)

    def eligible(self, features, unproductive, feedback_seen, covered):
        eligible = []
        for row in features:
            fit = self.fit[row.key]
            reason = fit.skip
            new = fit.terms - self.addressed[row.scope]
            same = (fit.kind, fit.challenge) in self.kinds[row.scope]
            needed = row.direct and row.scope not in feedback_seen
            corroboration = (
                row.scope in self.directional
                and row.scope not in covered
                and row.evidence not in self.read
            )
            new_practice = (
                row.evidence not in self.read
                and row.scope not in covered
                and bool(
                    fit.practices - self.practices[row.scope]
                    or fit.process - self.checked_steps[row.scope]
                )
            )
            exceptional = (
                new_practice
                or needed
                or corroboration
                or fit.challenge
                or fit.kind in {"measurement", "account"}
            )
            # Preserve selected rows for the ranker's original/digest tracking.
            if row.key in self.seen or row.project:
                eligible.append(row)
                continue
            if not reason and not exceptional:
                if fit.process and fit.process <= self.checked_steps[row.scope]:
                    reason = "covered_facets"
                elif row.key in self.background_only and (
                    same
                    and unproductive[row.scope] >= 2
                    or self.evidence_gaps
                    and any(
                        kind in {"context", "procedure"}
                        for kind, _ in self.kinds[row.scope]
                    )
                    and not new
                ):
                    reason = "low_information_gain"
                elif row.evidence in self.read and (len(new) < 2 or same):
                    reason = "similar_passage"
                elif row.scope in covered or same and not new:
                    reason = "covered_facets"
                elif unproductive[row.scope] >= 2 and (
                    (same and len(new) < 2) or (fit.kind == "context" and len(new) < 3)
                ):
                    reason = "low_information_gain"
                elif (
                    row.key in self.record_topics
                    and row.key not in self.record_priority
                    and self.record_topics[row.key] <= self.documented_topics[row.scope]
                    and not (fit.practices or fit.process or fit.detail)
                ):
                    reason = "covered_facets"
            # Prefer a specific, auditable reason (e.g. a covered facet)
            # when the same passage is also a weak discussion fallback.
            if (
                not reason
                and row.key in self.discussion_fallbacks
                and row.scope in self.reviewed_records
                and not (corroboration or needed)
            ):
                reason = "low_information_gain"
            if reason:
                self.skipped[row.key] = reason
                continue
            self.skipped.pop(row.key, None)
            score = min(100, fit.quality + 4 * min(4, len(new)))
            if self.contextual and fit.practices and not new_practice:
                score = max(0, score - 12)
            eligible.append(replace(row, score=score, counter=fit.challenge))
        return eligible

    def prioritize(self, rows):
        # The original ranker already accounts for market, independent hosts
        # and covered questions. Prefer a well-matched record to a weak denial.
        return sorted(
            rows,
            key=lambda r: (
                not r["needed"],
                not r["project"]
                and not any(kind == "project" for kind, _ in self.kinds[r["scope"]]),
                -self.record_priority.get(r["key"], 0),
                not (self.fit[r["key"]].process - self.checked_steps[r["scope"]]),
                "record_configuration"
                not in (self.fit[r["key"]].practices - self.practices[r["scope"]]),
                not (
                    self.task_context
                    and "documented_control"
                    in (self.fit[r["key"]].practices - self.practices[r["scope"]])
                ),
                not (
                    self.passage_context
                    and "pending_verification"
                    in (self.fit[r["key"]].practices - self.practices[r["scope"]])
                ),
                -self.fit[r["key"]].detail,
                not (self.fit[r["key"]].practices - self.practices[r["scope"]]),
                -r["score"],
                not r["project"],
            ),
        )

    def unread_reasons(self, chosen):
        selected = set(chosen)
        return {k: v for k, v in self.skipped.items() if k not in selected}
