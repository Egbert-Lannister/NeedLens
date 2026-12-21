"""Invalid local pagination is a durable result only for newly opted-in work."""

import copy

import pytest
from django.db import connection
from django.test.utils import CaptureQueriesContext
from test_agent_actions import add_material, create_run
from test_research_tool_loop import run_script

from need2code.harness.contracts import RunContext, ToolCall
from need2code.research import context_tools
from need2code.research.persistence import ResearchError

pytestmark = pytest.mark.django_db


@pytest.fixture
def read_scope():
    run, state, _ = create_run("analyzing")
    evidence_id = add_material(run)
    return context_tools.freeze_full_scope(run, state), evidence_id


def invoke(scope, name="research_find_evidence", args=None, **options):
    registry = context_tools.registry(
        scope, authorize=options.pop("authorize", lambda: None), **options
    )
    return registry.execute(
        ToolCall(name, args or {"cursor": "not-a-cursor"}, "cursor-test"),
        RunContext(scope["runId"], scope["ownerId"]),
    ).value


def test_bad_cursor_returns_explicit_rejection_after_authorization(read_scope):
    scope, _ = read_scope
    authorized = []
    with CaptureQueriesContext(connection) as queries:
        value = invoke(
            scope, cursor_feedback=True, authorize=lambda: authorized.append(True)
        )
    assert len(authorized) == 2
    assert value["protocol"] == context_tools.CURSOR_FEEDBACK_PROTOCOL
    assert value["request_rejected"] and value["results_returned"] is False
    assert value["error"]["code"] == "CONTEXT_INVALID_CURSOR"
    assert "unchanged filters" in value["error"]["message"]
    assert "evidence" not in value and "matched_count" not in value
    assert all(q["sql"].lstrip().upper().startswith("SELECT") for q in queries)
    successful = invoke(scope, args={"query": "lost"}, cursor_feedback=True)
    assert successful["matched_count"] == 1 and "request_rejected" not in successful


def test_old_registry_keeps_cursor_failure_and_definitions(read_scope):
    scope, _ = read_scope
    old = context_tools.registry(scope, authorize=lambda: None)
    explicit = context_tools.registry(
        scope, authorize=lambda: None, cursor_feedback=False
    )
    assert old.definitions() == explicit.definitions()
    assert context_tools.CURSOR_FEEDBACK_INSTRUCTIONS not in str(old.definitions())
    with pytest.raises(ResearchError, match="CONTEXT_INVALID_CURSOR"):
        invoke(scope)


@pytest.mark.parametrize("phase", [1, 2])
@pytest.mark.parametrize(
    "code", ["MEMORY_ACCESS_REVOKED", "CONTEXT_SCOPE_CHANGED", "CONTEXT_INVALID_CURSOR"]
)
def test_authorization_errors_are_never_error_receipts(read_scope, phase, code):
    scope, _ = read_scope
    count = 0

    def authorize():
        nonlocal count
        count += 1
        if count == phase:
            raise ResearchError(code, 403)

    with pytest.raises(ResearchError, match=code):
        invoke(scope, cursor_feedback=True, authorize=authorize)
    assert count == phase


def test_unknown_hypothesis_and_non_find_errors_remain_fatal(read_scope):
    scope, evidence = read_scope
    with pytest.raises(ResearchError, match="CONTEXT_REFERENCE_UNAVAILABLE"):
        invoke(
            scope,
            args={"hypothesis_id": "unapproved", "cursor": "bad"},
            cursor_feedback=True,
        )
    with pytest.raises(ResearchError, match="CONTEXT_INVALID_RANGE"):
        invoke(
            scope,
            "research_read_evidence",
            {"evidence_id": evidence, "start": 9999},
            cursor_feedback=True,
        )


@pytest.mark.parametrize(
    "code", ["MODEL_TIMEOUT", "MODEL_OUTCOME_UNKNOWN", "CORRUPT_EVIDENCE"]
)
def test_other_local_read_errors_remain_fatal(read_scope, monkeypatch, code):
    scope, _ = read_scope

    def fail(*args):
        raise ResearchError(code, 409)

    monkeypatch.setattr(context_tools, "_full_find", fail)
    with pytest.raises(ResearchError, match=code):
        invoke(scope, cursor_feedback=True)


def test_hybrid_provider_error_is_not_a_local_cursor_receipt(read_scope, monkeypatch):
    scope, _ = read_scope
    hybrid = copy.deepcopy(scope)
    hybrid["protocol"] = context_tools.HYBRID_PROTOCOL
    monkeypatch.setattr(context_tools, "_authorize_full_scope", lambda *args: None)

    def provider(*args):
        raise ResearchError("CONTEXT_INVALID_CURSOR", 400)

    registry = context_tools._full_registry(
        hybrid, authorize=lambda: None, hybrid_search=provider, cursor_feedback=True
    )
    with pytest.raises(ResearchError, match="CONTEXT_INVALID_CURSOR"):
        registry.execute(
            ToolCall("research_find_evidence", {"cursor": "bad"}, "hybrid-test"),
            RunContext(scope["runId"], scope["ownerId"]),
        )


@pytest.mark.parametrize("crash_point", ["checkpoint", "commit"])
def test_error_receipt_and_source_are_not_repeated_after_resume(tmp_path, crash_point):
    run_script(
        tmp_path,
        f"CRASH_POINT={crash_point!r}\n"
        + r"""
from need2code.research import context_tools
run=setup('executing',width=1)
source_calls=[];find_calls=[]
def collect(source,owner,spec,saved,**kwargs):
    source_calls.append(spec);return EMPTY.copy()
collection.deep.collect_page=collect
original_find=context_tools._full_find
def find(*args):
    find_calls.append(args[-1].cursor)
    return original_find(*args)
context_tools._full_find=find
async def request(target,body,timeout,cancelled):
    req=json.loads(body);calls.append(req)
    if len(calls)==1:return reply(ask('research_collect_page'))
    if len(calls)==2:return reply(ask('research_find_evidence',query='',cursor='bad-cursor'))
    history=json.loads(req['messages'][-1]['content'])['conversation']
    error=next(m['content'] for m in history if m.get('name')=='research_find_evidence')
    assert error['request_rejected'] and not error['results_returned']
    assert error['error']['code']=='CONTEXT_INVALID_CURSOR'
    return reply({'finish':True})
model_client._request=request
original_save=session_store.SessionStore.save_turn
original_commit=collection.commit
def crash_save(self,*args,**kwargs):
    result=original_save(self,*args,**kwargs)
    if any(r['value'].get('request_rejected') for r in kwargs.get('tool_receipts',[])):
        raise ResearchError('SYNTHETIC_SAVED_CURSOR_RECEIPT_CRASH')
    return result
def crash_commit(*args,**kwargs):raise ResearchError('SYNTHETIC_CURSOR_COMMIT_CRASH')
if CRASH_POINT=='checkpoint':session_store.SessionStore.save_turn=crash_save
else:collection.commit=crash_commit
try:advance(run)
except ResearchError as e:assert e.code.startswith('SYNTHETIC_'),e.code
else:raise AssertionError('Expected synthetic crash')
assert source_calls and len(source_calls)==1 and find_calls==['bad-cursor']
assert snapshots(run)[0]['toolCalls']==2
work=frozen(run)
assert work['agentRuntime']['readToolErrors']==context_tools.CURSOR_FEEDBACK_PROTOCOL
assert work['agentRuntime']['maxToolCalls']==16 and work['agentRuntime']['maxModelTurns']==16
session_store.SessionStore.save_turn=original_save
collection.commit=original_commit
resume(run);advance(run)
assert len(source_calls)==1 and find_calls==['bad-cursor'] and len(calls)==3
assert snapshots(run)[0]['toolCalls']==2 and snapshots(run)[0]['completed']
assert ResearchUsage.objects.filter(runId=run,purpose='research_agent_turn').count()==3
assert ResearchTask.objects.filter(runId=run,status='completed').count()==1
""",
    )


def test_old_frozen_runtime_remains_fatal(tmp_path):
    run_script(
        tmp_path,
        r"""
from need2code.research import context_tools
run=setup('analyzing',width=1)
original=tool_loop.prepare
def old_prepare(*args,**kwargs):
    work=original(*args,**kwargs);rt=work['agentRuntime']
    rt.pop('readToolErrors')
    rt['instructions']=rt['instructions'].replace(context_tools.CURSOR_FEEDBACK_INSTRUCTIONS,'')
    rt['tools']=tool_loop._registry(
        rt['scope'],lambda:None,projection='contextProjection' in rt,
        lexical_guidance=rt.get('responseRepair') in {
            tool_loop.CONTRACT_RESPONSE_REPAIR_PROTOCOL, tool_loop.MISSION_RESPONSE_REPAIR_PROTOCOL
        },
    ).definitions()
    return work
tool_loop.prepare=old_prepare
async def request(target,body,timeout,cancelled):
    calls.append(json.loads(body));return reply(ask('research_find_evidence',cursor='bad'))
model_client._request=request
try:advance(run)
except ResearchError as e:assert e.code=='CONTEXT_INVALID_CURSOR',e.code
else:raise AssertionError('Old frozen runtime must remain fatal')
assert len(calls)==1 and snapshots(run)[0]['toolCalls']==0
assert 'readToolErrors' not in frozen(run)['agentRuntime']
""",
    )


@pytest.mark.parametrize("limit_kind", ["model", "tool"])
def test_rejected_cursor_bills_model_and_respects_session_limit(tmp_path, limit_kind):
    run_script(
        tmp_path,
        f"LIMIT_KIND={limit_kind!r}\n"
        + r"""
run=setup('analyzing',width=1,limit=1 if LIMIT_KIND=='model' else 100)
if LIMIT_KIND=='tool':
    original=tool_loop.prepare
    def limited(*args,**kwargs):
        work=original(*args,**kwargs);work['agentRuntime']['maxToolCalls']=1;return work
    tool_loop.prepare=limited
async def request(target,body,timeout,cancelled):
    req=json.loads(body);calls.append(req)
    if LIMIT_KIND=='model' and len(calls)==2:
        return reply(final(req))
    return reply(ask('research_find_evidence',cursor='bad'))
model_client._request=request
if LIMIT_KIND=='model':
    advance(run)
    assert run.error!='AGENT_BUDGET_EXHAUSTED'
    assert len(calls)==2 and snapshots(run)[0]['completed']
    assert ResearchProcessedEvidenceV3.objects.filter(runId=run.pk).count()==1
else:
    try:advance(run)
    except ResearchError as e:assert e.code=='AGENT_SESSION_TOOL_LIMIT',e.code
    else:raise AssertionError('Tool budget must remain enforced')
    assert len(calls)==2
assert snapshots(run)[0]['toolCalls']==1
assert ResearchUsage.objects.filter(runId=run,purpose='research_agent_turn').count()==len(calls)
""",
    )
