"""Real SQLite/process boundaries, beyond mocked ORM calls."""

import json
import os
import subprocess
import sys


def test_concurrent_lease_idempotency_and_process_loss(tmp_path):
    env = dict(
        os.environ,
        NEED2CODE_DATABASE=str(tmp_path / "concurrency.db"),
        NEED2CODE_SECRET_KEY="synthetic-concurrency-key",
        DJANGO_SETTINGS_MODULE="need2code.settings",
    )
    flags = subprocess.CREATE_NO_WINDOW if os.name == "nt" else 0
    prefix = "import django; django.setup()\n"
    setup = (
        prefix
        + """
import json
from concurrent.futures import ThreadPoolExecutor
from django.core.management import call_command
from django.db import close_old_connections
from need2code.core.models import User, Project, ValidationRun, ResearchProjectGroup
from need2code.research.persistence import acquire_lease, release_lease
from need2code.research.memory import group_name
call_command('migrate', verbosity=0)
owner = User.objects.create(id='owner', email='concurrency@example.com')
project = Project.objects.create(id='project', userId=owner, title='Concurrent', ideaDescription='Synthetic')
run = ValidationRun.objects.create(id='run', projectId=project, objective='test', engineVersion=3, researchState='{"revision":1}')
def acquire(_):
    close_old_connections()
    try:
        return acquire_lease(run.pk, owner.pk)
    finally:
        close_old_connections()
with ThreadPoolExecutor(max_workers=8) as pool:
    tokens = list(pool.map(acquire, range(8)))
assert sum(value is not None for value in tokens) == 1
release_lease(run.pk, next(value for value in tokens if value))
body = {'name':'Concurrent group','expectedRevision':0,'idempotencyKey':'same-operation-key'}
def create(_):
    close_old_connections()
    try:
        return group_name(owner.pk, body)['id']
    finally:
        close_old_connections()
with ThreadPoolExecutor(max_workers=8) as pool:
    groups = list(pool.map(create, range(8)))
assert len(set(groups)) == 1 and ResearchProjectGroup.objects.count() == 1
from need2code.core.models import SignalImportDraft, EvidenceSource, PublicComment
from need2code.core.signals import confirm_draft
from need2code.core.http import ApiError
draft = SignalImportDraft.objects.create(projectId=project, sourceType='community', sourceName='Concurrent import', headers='["content"]', previewRows='[]', rows='[{"content":"One original"}]', guessedMapping='{"content":"content"}')
def confirm(_):
    close_old_connections()
    try:
        try:
            return confirm_draft(owner.pk, project.pk, {'draft_id':draft.pk,'mapping':{'content':'content'}})['imported']
        except ApiError as error:
            assert error.status == 404
            return 0
    finally:
        close_old_connections()
with ThreadPoolExecutor(max_workers=8) as pool:
    confirmed = list(pool.map(confirm, range(8)))
assert sum(confirmed) == 1
assert EvidenceSource.objects.count() == PublicComment.objects.count() == 1
print(json.dumps({'leases':1,'groups':1}))
"""
    )
    result = subprocess.run(
        [sys.executable, "-c", setup],
        env=env,
        capture_output=True,
        timeout=60,
        creationflags=flags,
        check=False,
    )
    assert result.returncode == 0, result.stderr.decode(errors="replace")
    assert json.loads(result.stdout) == {"leases": 1, "groups": 1}
    crash = (
        prefix
        + """
import os
from need2code.research.persistence import acquire_lease
from need2code.research.ledger import Call, begin
token = acquire_lease('run', 'owner', seconds=1)
assert token
begin(Call('owner','run',1,token,'a'*64,0,'crash_probe'), 'b'*64, {'endpoint':'https://synthetic.invalid','model':'frozen'})
os._exit(17)
"""
    )
    crashed = subprocess.run(
        [sys.executable, "-c", crash],
        env=env,
        capture_output=True,
        timeout=20,
        creationflags=flags,
        check=False,
    )
    assert crashed.returncode == 17, crashed.stderr.decode(errors="replace")
    recover = (
        prefix
        + """
from datetime import timedelta
from django.utils import timezone
from need2code.core.models import ValidationRun, ResearchMemoryOperation, ResearchUsage
from need2code.research.persistence import acquire_lease, ResearchError
from need2code.research.ledger import Call, begin, pending_unknown_ids
# Move the persisted lease deadline, rather than sleep or depend on CPU speed.
ValidationRun.objects.filter(pk='run').update(leaseUntil=timezone.now()-timedelta(seconds=1))
token = acquire_lease('run','owner')
assert token
unknown = pending_unknown_ids('owner','run',1)
assert len(unknown) == 1 and ResearchUsage.objects.count() == 0
try:
    begin(Call('owner','run',1,token,'a'*64,0,'crash_probe'), 'b'*64, {'endpoint':'https://synthetic.invalid','model':'frozen'})
except ResearchError as error:
    assert error.code == 'MODEL_RECOVERY_UNKNOWN_REQUIRES_RESUME'
else:
    raise AssertionError('Unapproved second call was reserved')
assert ResearchMemoryOperation.objects.filter(scope__startswith='research-model:').count() == 1
print('unknown-preserved-no-retry')
"""
    )
    recovered = subprocess.run(
        [sys.executable, "-c", recover],
        env=env,
        capture_output=True,
        timeout=20,
        creationflags=flags,
        check=False,
    )
    assert recovered.returncode == 0, recovered.stderr.decode(errors="replace")
    assert recovered.stdout.strip() == b"unknown-preserved-no-retry"
