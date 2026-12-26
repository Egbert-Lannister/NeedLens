"""Local, replayable scenario hints for already authorized originals.

The scheduler looks for observable actions and constraints. Publication hosts,
article types and these hints may affect reading order, never an evidence role.
"""

import re

from need2code.sources.search_priority import _GUIDE, _STEP

from .reading_priority import _CONTRAST, _terms

# Words that describe work in many different settings can't by themselves
# establish that a manual is about the requested population.
_GENERIC_ACTORS = _terms(
    "流程 运营 人员 经理 提供 产品 团队 平台 服务 工作 使用 部门 用户 "
    "process workflow workflows operations product products platform provider "
    "organization management teams using services"
)
_JOIN = re.compile(r"[的与了及为或和]")
_LIST_ITEM = re.compile(r"(?<![\d.])\d{1,3}[.、)](?!\d)")
_INSTRUCTION = re.compile(
    r"启用|开启|关闭|配置|筛选|输入|选项|菜单|开关|勾选|按钮|默认|路径|导出|设置|参数|"
    r"\b(?:enable|disable|filter|parameter|settings?|options?|configure|export|default)\b"
)
_BOUNDARY = re.compile(
    r"仅限|必须|不支持|不得|不能|超时|超过|之前|之后|自动标记|不等于|权限|限制|禁止|"
    r"\b(?:must|unless|only if|cannot|timeout|before|after|unsupported|permission)\b"
)
_DIAGNOSIS = re.compile(
    r"排查|故障|纠错|解决步骤|不一致|不相符|误报|漏报|漏记|"
    r"\b(?:troubleshoot\w*|diagnos\w*|discrepanc\w*|mismatch\w*|incorrect|errors?)\b"
)
_CHECK = re.compile(
    r"逐[笔条项一]|清点|核对|核查|复核|对账|比对|验证|审计|"
    r"\b(?:reconcil\w*|double.check|audit\w*|compare|verify|cross.check)\b"
)
_TRANSITION = re.compile(
    r"→|状态|标记|转为|未完成|负责人|时限|"
    r"\b(?:status|state|transition|mark as|assigned|owner|deadline)\b"
)
_OPEN = re.compile(
    r"未完成|未解决|待处理|尚未|待办|负责人|时限|截止|"
    r"\b(?:pending|unresolved|unfinished|outstanding|incomplete|overdue|assigned|deadline)\b"
)
_INSPECT = re.compile(
    r"检查|审查|查看|确认|"
    r"\b(?:inspect|review|check|confirm|view)\b"
)


def specific_actors(actors):
    return {term for term in actors - _GENERIC_ACTORS if not _JOIN.search(term)}


def restore_setting(words, setting, goal, subjects):
    """A pivot may name the population as well as the event.

    Prefer a unique complete query word common to audience and objective over
    incidental n-grams. Do not displace a separate named setting or guess
    between multiple shared event words.
    """
    candidates = words & subjects & goal
    if not setting & (words | goal) and len(candidates) == 1:
        return candidates
    return set()


def product_label(host, headings, windows, pivots, setting):
    """A product walkthrough can be hosted outside the publisher's manual.

    A matching DNS label is only a reading hint. Require two planned facets
    in both the title and local body, and later an instruction naming the
    same product. No URL, origin or evidence classifications change here.
    """
    if not host or not pivots:
        return ""
    label = host.split(".")[-2]
    if len(label) < 4 or label not in specific_actors(headings):
        return ""
    if not any(
        local_facets(pivots, terms & headings, setting)[1] for _, terms in windows
    ):
        return ""
    return label


def product_step(label, passage, topic, pivots, setting):
    if not label:
        return False
    for line in re.split(r"[。！？!?;；]|\.\s", passage):
        terms = _terms(line)
        if (
            label in terms
            and terms & (topic - setting)
            and local_facets(pivots, terms, setting)[0]
            and (_CHECK.search(line) or _INSPECT.search(line) or _STEP.search(line))
        ):
            return True
    return False


def checks_open_work(passage):
    return any(
        _OPEN.search(line) and (_CHECK.search(line) or _INSPECT.search(line))
        for line in re.split(r"[。！？!?;；]|\.\s", passage)
    )


def local_facets(pivots, terms, setting):
    """Keep complete, non-population facets of a single approved task together.

    A shared fragment of a multiword feature can refer to a different action.
    Never combine two partial hits from unrelated searches into one match.
    """
    matched = set()
    paired = False
    for _, groups in pivots:
        hits = [g for g in groups if g - setting and g <= terms]
        for group in hits:
            matched.update(group - setting)
        if any((a - setting).isdisjoint(b) for a in hits for b in hits):
            paired = True
    return matched, paired


def constrained_action(passage):
    return bool(_INSTRUCTION.search(passage) and _BOUNDARY.search(passage))


def list_entries(passage):
    """Do not match actors, commands and conditions from unrelated list items."""
    parts = _LIST_ITEM.split(passage)
    return parts if len(parts) > 3 else []


def subject_link(passage, subject, actors, goal, challenge):
    """Check the population and event together, excluding incidental negation."""
    for clause in re.split(r"[,。！？!?;；:]|\.\s|\s{2,}", passage):
        terms = _terms(clause)
        if not terms & subject:
            continue
        if terms & actors and terms & goal:
            return True
        if challenge and terms & goal and _CONTRAST.search(clause):
            return True
    return False


def practices(passage, title, reference, local_match):
    """Identify complementary details in a relevant local passage, not a URL."""
    if not local_match:
        return frozenset()
    facets = set()
    action = _STEP.search(passage) or _INSTRUCTION.search(passage)
    limit = _BOUNDARY.search(passage)
    transition = _TRANSITION.search(passage)
    check = _CHECK.search(passage)
    diagnostic = _DIAGNOSIS.search(title) or _DIAGNOSIS.search(passage)
    if reference and action and (limit or transition or _GUIDE.search(title)):
        facets.add("documented_control")
    if diagnostic and check and (transition or limit):
        facets.add("verification_path")
    if action and limit and transition:
        facets.add("operating_limit")
    return frozenset(facets)
