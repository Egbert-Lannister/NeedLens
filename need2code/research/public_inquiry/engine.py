"""A public claim agent with a commitment boundary after each independent review."""

import re
from dataclasses import asdict
from urllib.parse import urlsplit

from . import access, claims, contrast, focus, guided
from . import allocation as a
from . import reasoning as r
from .isolation import alternatives, disclosure, exact_segments, trim_links, visible
from .runtime import digest


def _terms(text):
    return {w for w in re.findall(r"\w+", text.casefold()) if len(w) > 2}


def passage(text, topic, test, size):
    """Admit one continuous original window. Keep raw offsets for exact recovery."""
    query = _terms(test.query)
    background = _terms(topic["claim"] + " " + test.separates) - query
    last = max(0, len(text) - size)
    offsets = [*range(0, last, max(1, size // 3)), last]

    def score(start):
        tokens = _terms(text[start : start + size])
        return len(query & tokens), len(background & tokens)

    offset = max(offsets, key=score)
    return offset, text[offset : offset + size]


def _leads(candidates, seen):
    return {
        i: {
            "id": i,
            "host": urlsplit(c["url"]).hostname,
            "title": c["title"][:200],
            "preview": c["snippet"][:330],
        }
        for i, c in enumerate(candidates)
        if c["url"] not in seen
    }


def _read(rt, topic, task, seen, target=None, plan=None):
    search = {"language": "en", "query": task.query}
    response = rt.event("search", "discovery", search)
    candidates = response.get("leads", [])
    options = _leads(candidates, seen)
    policy = access.previous(rt.rows) if contrast.active(rt) else None
    if policy:
        for i in tuple(options):
            reason = policy.reason(candidates[i]["url"])
            if reason:
                rt.note("unavailable_lead", {"id": i, "cause": reason})
                del options[i]
    if not options:
        return None
    raw = rt.model(
        "select",
        r.SELECT + ("\n" + contrast.NAVIGATE if target else ""),
        {
            "question": topic,
            "test": task.separates,
            **({"nextObservation": target} if target else {}),
            "candidates": list(options.values()),
            "previousHosts": sorted({urlsplit(u).hostname for u in seen}),
        },
    )
    order = a.parse(r.Selection, raw)
    if (
        not order
        or not set(order.order) <= options.keys()
        or len(set(order.order)) != len(order.order)
    ):
        rt.note("invalid_selection", {})
        return None
    if order.exposed or disclosure(order.why):
        rt.note("suspected_disclosure", {"stage": "select", "ids": order.exposed})
    for i in order.order:
        if i in order.exposed:
            continue
        url = candidates[i]["url"]
        if policy and (reason := policy.reason(url)):
            rt.note("unavailable_backup", {"id": i, "cause": reason})
            continue
        result = rt.event(
            "page", "extract", {"url": url, "language": "en", "kind": "extract"}
        )
        if policy:
            policy.record(url, result)
        pages = result.get("pages", [])
        if len(pages) != 1 or pages[0]["url"] in seen:
            continue
        page = pages[0]
        seen.extend(dict.fromkeys([url, page["url"]]))
        body = digest(page["text"])
        if policy and body in policy.bodies:
            rt.note("duplicate_body", {"id": i, "body": body})
            continue
        size = min(4000, rt.budget["window_chars"])
        original = passage(page["text"], topic, task, size)
        start, raw_text = original
        if policy and plan:
            start, raw_text = focus.select(
                page["text"],
                topic,
                task,
                size,
                plan=plan,
                target=target,
                baseline=original,
            )
        if policy:
            start, raw_text = trim_links(page["text"], (start, raw_text))
        text, _ = visible(raw_text)
        if not text:
            continue
        src = {
            "url": page["url"],
            "title": page["title"][:240],
            "slot": task.slot,
            "receipt": rt.parent,
            "body": body,
            "offset": start,
            "length": len(raw_text),
        }
        if policy and start != original[0]:
            src["initialOffset"] = original[0]
        if policy and target and plan:
            # Measure effect by removing the target offline, outside the run.
            src["targetSupplied"] = target["basis"]
        rt.event("window", "read", src)
        return src, text, raw_text
    return None


def _review(rt, topic, task, page, vocabulary=(), parts=(), *, unique_only=False):
    src, text, raw = page
    scope = {
        "question": topic,
        "title": src["title"],
        "publisher": urlsplit(src["url"]).hostname,
        "passage": text,
    }
    if parts:
        scope["parts"] = parts
    instruction, request = r.READ, dict(scope, test=task.separates)
    if guided.active(rt) or contrast.active(rt):
        instruction = contrast.READ if contrast.active(rt) else guided.READ
        request["plannedWords"] = list(vocabulary)
    contracts = contrast if contrast.active(rt) else r
    extraction = a.parse(
        contracts.Extraction, rt.model("analysis", instruction, request)
    )
    if extraction and extraction.exposed:
        rt.note("suspected_disclosure", {"stage": "analysis"})
        return None
    if not extraction or not extraction.finding:
        rt.note("no_finding" if extraction else "invalid_analysis", {})
        return None
    fact = extraction.finding
    ordinal = None if unique_only else getattr(extraction, "occurrence", None)
    segments = exact_segments(raw, fact.quote, occurrence=ordinal)
    positions = []
    if not segments and contrast.active(rt) and not unique_only and ordinal is None:
        positions = alternatives(text, fact.quote)
    if not segments and not positions:
        rt.note("unbound_quote", {})
        return None
    request = dict(scope, finding=fact.model_dump())
    reviews = []
    receipts = []
    review_type = contrast.PartReview if parts else contracts.Review
    for kind, prompt in (("semantic", r.SEMANTIC), ("fidelity", r.FIDELITY)):
        if contrast.active(rt) and fact.alternateTerm:
            prompt += "\n" + contrast.SECOND
        if ordinal is not None:
            request["occurrence"] = ordinal
            prompt += "\n" + contrast.LOCATE
        elif positions:
            request["matchOffsets"] = positions
            prompt += "\n" + contrast.RESOLVE
        if parts:
            prompt += "\n" + claims.REVIEW
        review = a.parse(review_type, rt.model(kind, prompt, request))
        if ordinal is not None and (not review or review.located != ordinal):
            review = None
        reviews.append(review)
        receipts.append(rt.parent)
    if positions:
        first, second = reviews
        if (
            first
            and first.accept
            and second
            and second.accept
            and first.located == second.located
            and first.located
            and first.located <= len(positions)
        ):
            ordinal = first.located
            segments = exact_segments(raw, fact.quote, occurrence=ordinal)
        if not segments:
            rt.note("unbound_quote", {"reviews": receipts})
            return None
    assert segments
    source = dict(
        src,
        quoteSpans=[[src["offset"] + a, src["offset"] + b] for a, b in segments],
        reviews=receipts,
    )
    if ordinal is not None:
        source["occurrence"] = ordinal
    ref = "f" + digest(source)[:9]
    finding = (
        contrast.certify(ref, fact, reviews, source, vocabulary, parts, passage=text)
        if contrast.active(rt)
        else r.verified(ref, fact, reviews, source)
    )
    rt.note("verified" if finding else "rejected", finding or {"reviews": receipts})
    return finding


def packet(findings):
    """No previews, original instructions, rejected findings or tentative plans."""
    return [
        dict(
            f,
            source={
                "host": urlsplit(f["source"]["url"]).hostname,
                "title": f["source"]["title"],
            },
        )
        for f in findings
    ]


def collect(rt, topic, task, seen, vocabulary=(), *, target=None, parts=(), plan=None):
    before = rt.left()
    rt.note("dispatch", {"task": asdict(task), "before": before})
    page = _read(rt, topic, task, seen, target, plan)
    fact = _review(rt, topic, task, page, vocabulary, parts) if page else None
    after = rt.left()
    spent = {k: before[k] - after[k] for k in a.UNIT}
    if any(v > a.UNIT[k] for k, v in spent.items()):
        raise ValueError("Invalid ticket consumption")
    rt.note(
        "settled",
        {
            "task": asdict(task),
            "spent": spent,
            "remaining": after,
            "accepted": fact["ref"] if fact else None,
        },
    )
    return fact


def start(rt, topic):
    """The common prefix is executed once, before a policy is assigned."""
    guided_plan = guided.active(rt) or contrast.active(rt)
    prompt = (
        contrast.PLAN if contrast.active(rt) else guided.PLAN if guided_plan else r.PLAN
    )
    raw = rt.model("plan", prompt, {"question": topic})
    raw, parts = claims.split(raw) if contrast.active(rt) else (raw, [])
    plan = guided.parse_plan(raw) if guided_plan else a.parse(a.Plan, raw)
    try:
        queue = a.tickets(plan) if plan else ()
    except ValueError:
        queue = ()
    if not queue:
        rt.note("invalid_plan", {})
        return None
    if not a.room(rt.left(), queue)["fits"]:
        raise ValueError("Plan would consume protected delivery reserve")
    seen: list[str] = []
    rt.note(
        "book",
        {
            "tickets": [asdict(t) for t in queue],
            "capacity": a.UNIT,
            "delivery": a.FINAL,
        },
    )
    words = guided.vocabulary(plan) if guided_plan else ()
    first = collect(rt, topic, queue[0], seen, words, parts=parts, plan=plan)
    prefix = {"plan": plan.model_dump(), "seen": seen, "first": first}
    if parts:
        prefix["parts"] = parts
    return prefix


def _update(rt, arm, topic, plan, queue, findings, fresh, used, parts=()):
    context = {
        "question": topic,
        "initial": plan.model_dump(),
        "verified": packet(findings),
        "fresh": [f["ref"] for f in fresh],
    }
    instruction = r.STATE
    if arm in ("B", "C"):
        context["remaining"] = [asdict(t) for t in queue]
        context["costPerSlot"] = a.UNIT
        instruction += "\n" + r.FORECAST
    if arm == "C" and any(not t.protected and t.origin == "plan" for t in queue):
        instruction += "\n" + r.PROPOSE
    if contrast.active(rt):
        update = contrast.revise(rt, context, arm, queue, plan, fresh, parts)
    elif guided.active(rt):
        update = guided.revise(rt, context, arm, queue, plan, fresh)
    else:
        update = a.parse(a.Update, rt.model("revise", instruction, context))
    if (
        not update
        or not set(update.refs) <= {f["ref"] for f in findings}
        or not set(update.refs).intersection(context["fresh"])
    ):
        rt.note("invalid_revision", {})
        return None, queue
    args = {
        "plan": plan,
        "fresh": fresh,
        "findings": findings,
        "used": used,
        "left": rt.left(),
    }
    actual = a.decide(arm, queue, update, **args)
    # Mechanical removal is an authorization control. A new model decision without
    # the trigger is a separate experiment and cannot be substituted here.
    without = a.decide(
        arm,
        queue,
        update,
        **dict(args, fresh=[], findings=[f for f in findings if f not in fresh]),
    )
    rt.note(
        "allocation",
        {
            "basis": context["fresh"],
            "before": [asdict(t) for t in queue],
            "after": [asdict(t) for t in actual.queue],
            "reason": actual.reason,
            **(
                {"proposal": update.probe.model_dump()}
                if (guided.active(rt) or contrast.active(rt)) and update.probe
                else {}
            ),
            "transfer": actual.transfer,
            "removed_gate": [asdict(t) for t in without.queue],
            "room": a.room(rt.left(), actual.queue),
        },
    )
    return update.model_dump(include={"refs", "inference", "unresolved"}), actual.queue


def finish(rt, arm, topic, prefix):
    if arm not in ("A", "B", "C"):
        raise ValueError("Unregistered policy")
    rt.note("arm", {"policy": arm, "prefix": digest(prefix)})
    plan = a.Plan.model_validate(prefix["plan"])
    parts = prefix.get("parts", ()) if contrast.active(rt) else ()
    queue = a.tickets(plan)[1:]
    seen = list(prefix["seen"])
    current = prefix["first"]
    findings: list[dict] = []
    steps = []
    used = [plan.tests[0].query]
    words = guided.vocabulary(plan) if guided.active(rt) or contrast.active(rt) else ()
    while True:
        if current:
            findings.append(current)
        if not queue:
            break
        status = a.room(rt.left(), queue)
        if current and contrast.active(rt):
            # room() covers future decisions. Here this decision is still unpaid.
            for key in ("actions", "model_calls"):
                status["committed"][key] += 1
                status["fits"] &= status["committed"][key] <= status["remaining"][key]
        rt.note(
            "boundary",
            dict(
                status,
                trigger=current["ref"] if current else None,
                optional=[
                    t.slot for t in queue if not t.protected and t.origin == "plan"
                ],
            ),
        )
        if not status["fits"]:
            raise ValueError("Protected capacity no longer available")
        if current:
            step, queue = _update(
                rt, arm, topic, plan, queue, findings, [current], used, parts
            )
            if step:
                steps.append(step)
        task, queue = queue[0], queue[1:]
        used.append(task.query)
        target = (
            contrast.target(steps, findings, parts)
            if contrast.active(rt) and arm == "C"
            else None
        )
        current = collect(
            rt, topic, task, seen, words, target=target, parts=parts, plan=plan
        )
    data = {"question": topic, "verified": packet(findings)}
    if parts:
        _, audit, answer = claims.resolve(rt, dict(data, parts=parts, reasoning=steps))
    else:
        audit, answer = _resolve(rt, data, steps, findings)
    rt.note(
        "delivery",
        {
            "answer": answer,
            "audit": audit.model_dump() if audit else None,
            "admitted": [f["ref"] for f in findings],
            "remaining": rt.left(),
        },
    )
    return answer


def _resolve(rt, data, steps, findings):
    prompt = contrast.JUDGE if contrast.active(rt) else r.JUDGE
    draft = a.parse(r.Answer, rt.model("answer", prompt, dict(data, reasoning=steps)))
    audit = None
    if draft:
        audit = a.parse(
            r.Audit,
            rt.model(
                "final_audit",
                contrast.CHECK if contrast.active(rt) else r.FINAL_CHECK,
                dict(data, answer=draft.model_dump()),
            ),
        )
    answer = (contrast.close if contrast.active(rt) else r.close)(
        draft, audit, findings
    )
    return audit, answer
