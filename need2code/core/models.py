import uuid
from typing import ClassVar

from django.contrib.auth.base_user import AbstractBaseUser
from django.db import models
from django.utils import timezone


def new_id():
    return uuid.uuid4().hex


class User(AbstractBaseUser):
    id = models.TextField(primary_key=True, default=new_id)
    email = models.TextField(unique=True)
    password = models.TextField(db_column="passwordHash")
    name = models.TextField(null=True, blank=True)
    avatarUrl = models.TextField(null=True, blank=True)
    llmProvider = models.TextField(null=True, blank=True)
    llmApiKey = models.TextField(null=True, blank=True)
    llmBaseUrl = models.TextField(null=True, blank=True)
    llmModel = models.TextField(null=True, blank=True)
    tavilyApiKey = models.TextField(null=True, blank=True)
    firecrawlApiKey = models.TextField(null=True, blank=True)
    githubToken = models.TextField(null=True, blank=True)
    createdAt = models.DateTimeField(default=timezone.now)
    updatedAt = models.DateTimeField(default=timezone.now)
    USERNAME_FIELD = "email"
    REQUIRED_FIELDS: ClassVar[list] = []
    is_active = True
    is_staff = False

    class Meta:
        db_table = "User"


class Project(models.Model):
    id = models.TextField(primary_key=True, default=new_id)
    userId = models.ForeignKey(
        "User", on_delete=models.CASCADE, db_column="userId", related_name="+"
    )
    title = models.TextField()
    ideaDescription = models.TextField()
    targetUsers = models.TextField(null=True, blank=True)
    problemStatement = models.TextField(null=True, blank=True)
    currentAlternatives = models.TextField(null=True, blank=True)
    expectedSolution = models.TextField(null=True, blank=True)
    expectedPricing = models.TextField(null=True, blank=True)
    keyQuestions = models.TextField(null=True, blank=True)
    status = models.TextField(default="draft")
    createdAt = models.DateTimeField(default=timezone.now)
    updatedAt = models.DateTimeField(default=timezone.now)

    class Meta:
        db_table = "Project"


class Hypothesis(models.Model):
    id = models.TextField(primary_key=True, default=new_id)
    projectId = models.ForeignKey(
        "Project", on_delete=models.CASCADE, db_column="projectId", related_name="+"
    )
    hypothesis = models.TextField()
    whyItMatters = models.TextField(null=True, blank=True)
    validationMethod = models.TextField(null=True, blank=True)
    riskLevel = models.TextField(null=True, blank=True)
    relatedQuestions = models.TextField(default="[]")
    orderIndex = models.IntegerField(default=0)
    createdAt = models.DateTimeField(default=timezone.now)
    updatedAt = models.DateTimeField(default=timezone.now)

    class Meta:
        db_table = "Hypothesis"


class Survey(models.Model):
    id = models.TextField(primary_key=True, default=new_id)
    projectId = models.ForeignKey(
        "Project", on_delete=models.CASCADE, db_column="projectId", related_name="+"
    )
    title = models.TextField()
    description = models.TextField(null=True, blank=True)
    status = models.TextField(default="draft")
    publicId = models.TextField(null=True, blank=True, unique=True)
    thankYouMessage = models.TextField(null=True, blank=True)
    allowAnonymous = models.BooleanField(default=True)
    publishedAt = models.DateTimeField(null=True, blank=True)
    closedAt = models.DateTimeField(null=True, blank=True)
    createdAt = models.DateTimeField(default=timezone.now)
    updatedAt = models.DateTimeField(default=timezone.now)

    class Meta:
        db_table = "Survey"


class SurveyQuestion(models.Model):
    id = models.TextField(primary_key=True, default=new_id)
    surveyId = models.ForeignKey(
        "Survey", on_delete=models.CASCADE, db_column="surveyId", related_name="+"
    )
    type = models.TextField()
    title = models.TextField()
    description = models.TextField(null=True, blank=True)
    required = models.BooleanField(default=False)
    options = models.TextField(default="[]")
    validationGoal = models.TextField(null=True, blank=True)
    analysisHint = models.TextField(null=True, blank=True)
    orderIndex = models.IntegerField(default=0)
    createdAt = models.DateTimeField(default=timezone.now)
    updatedAt = models.DateTimeField(default=timezone.now)

    class Meta:
        db_table = "SurveyQuestion"


class SurveyResponse(models.Model):
    id = models.TextField(primary_key=True, default=new_id)
    surveyId = models.ForeignKey(
        "Survey", on_delete=models.CASCADE, db_column="surveyId", related_name="+"
    )
    respondentId = models.TextField(null=True, blank=True)
    answers = models.TextField()
    source = models.TextField(null=True, blank=True)
    referrer = models.TextField(null=True, blank=True)
    ipHash = models.TextField(null=True, blank=True)
    userAgent = models.TextField(null=True, blank=True)
    submittedAt = models.DateTimeField(default=timezone.now)

    class Meta:
        db_table = "SurveyResponse"


class ImportedResponseFile(models.Model):
    id = models.TextField(primary_key=True, default=new_id)
    projectId = models.ForeignKey(
        "Project", on_delete=models.CASCADE, db_column="projectId", related_name="+"
    )
    surveyId = models.TextField(null=True, blank=True)
    fileName = models.TextField(null=True, blank=True)
    fileType = models.TextField(null=True, blank=True)
    rowCount = models.IntegerField(default=0)
    preview = models.TextField(null=True, blank=True)
    status = models.TextField(default="uploaded")
    createdAt = models.DateTimeField(default=timezone.now)

    class Meta:
        db_table = "ImportedResponseFile"


class AiOutput(models.Model):
    id = models.TextField(primary_key=True, default=new_id)
    projectId = models.ForeignKey(
        "Project", on_delete=models.CASCADE, db_column="projectId", related_name="+"
    )
    type = models.TextField()
    content = models.TextField()
    modelName = models.TextField(null=True, blank=True)
    promptVersion = models.TextField(null=True, blank=True)
    createdAt = models.DateTimeField(default=timezone.now)
    updatedAt = models.DateTimeField(default=timezone.now)

    class Meta:
        db_table = "AiOutput"


class EvidenceSource(models.Model):
    id = models.TextField(primary_key=True, default=new_id)
    projectId = models.ForeignKey(
        "Project", on_delete=models.CASCADE, db_column="projectId", related_name="+"
    )
    type = models.TextField()
    name = models.TextField()
    description = models.TextField(null=True, blank=True)
    status = models.TextField(default="active")
    createdAt = models.DateTimeField(default=timezone.now)
    updatedAt = models.DateTimeField(default=timezone.now)

    class Meta:
        db_table = "EvidenceSource"


class Competitor(models.Model):
    id = models.TextField(primary_key=True, default=new_id)
    projectId = models.ForeignKey(
        "Project", on_delete=models.CASCADE, db_column="projectId", related_name="+"
    )
    name = models.TextField()
    url = models.TextField(null=True, blank=True)
    description = models.TextField(null=True, blank=True)
    createdAt = models.DateTimeField(default=timezone.now)
    updatedAt = models.DateTimeField(default=timezone.now)

    class Meta:
        db_table = "Competitor"


class PublicComment(models.Model):
    id = models.TextField(primary_key=True, default=new_id)
    projectId = models.ForeignKey(
        "Project", on_delete=models.CASCADE, db_column="projectId", related_name="+"
    )
    sourceId = models.ForeignKey(
        "EvidenceSource",
        on_delete=models.SET_NULL,
        db_column="sourceId",
        related_name="+",
        null=True,
        blank=True,
    )
    competitorId = models.ForeignKey(
        "Competitor",
        on_delete=models.SET_NULL,
        db_column="competitorId",
        related_name="+",
        null=True,
        blank=True,
    )
    sourceType = models.TextField()
    sourceName = models.TextField()
    content = models.TextField()
    author = models.TextField(null=True, blank=True)
    rating = models.FloatField(null=True, blank=True)
    url = models.TextField(null=True, blank=True)
    publishedAt = models.DateTimeField(null=True, blank=True)
    metadata = models.TextField(null=True, blank=True)
    createdAt = models.DateTimeField(default=timezone.now)

    class Meta:
        db_table = "PublicComment"


class ValidationInsight(models.Model):
    id = models.TextField(primary_key=True, default=new_id)
    projectId = models.ForeignKey(
        "Project", on_delete=models.CASCADE, db_column="projectId", related_name="+"
    )
    sourceId = models.ForeignKey(
        "EvidenceSource",
        on_delete=models.SET_NULL,
        db_column="sourceId",
        related_name="+",
        null=True,
        blank=True,
    )
    type = models.TextField()
    content = models.TextField()
    rawOutput = models.TextField(null=True, blank=True)
    summary = models.TextField(null=True, blank=True)
    confidence = models.TextField(null=True, blank=True)
    modelName = models.TextField(null=True, blank=True)
    promptVersion = models.TextField(null=True, blank=True)
    createdAt = models.DateTimeField(default=timezone.now)
    updatedAt = models.DateTimeField(default=timezone.now)

    class Meta:
        db_table = "ValidationInsight"


class SignalImportDraft(models.Model):
    id = models.TextField(primary_key=True, default=new_id)
    projectId = models.ForeignKey(
        "Project", on_delete=models.CASCADE, db_column="projectId", related_name="+"
    )
    sourceType = models.TextField()
    sourceName = models.TextField()
    fileName = models.TextField(null=True, blank=True)
    headers = models.TextField()
    previewRows = models.TextField()
    rows = models.TextField()
    guessedMapping = models.TextField()
    status = models.TextField(default="preview")
    createdAt = models.DateTimeField(default=timezone.now)
    updatedAt = models.DateTimeField(default=timezone.now)

    class Meta:
        db_table = "SignalImportDraft"


class DiscoveryQuery(models.Model):
    id = models.TextField(primary_key=True, default=new_id)
    projectId = models.ForeignKey(
        "Project", on_delete=models.CASCADE, db_column="projectId", related_name="+"
    )
    query = models.TextField()
    provider = models.TextField(default="tavily")
    status = models.TextField(default="pending")
    createdAt = models.DateTimeField(default=timezone.now)
    updatedAt = models.DateTimeField(default=timezone.now)

    class Meta:
        db_table = "DiscoveryQuery"
        indexes: ClassVar[list] = [models.Index(fields=["projectId", "createdAt"])]


class DiscoveredSource(models.Model):
    id = models.TextField(primary_key=True, default=new_id)
    projectId = models.ForeignKey(
        "Project", on_delete=models.CASCADE, db_column="projectId", related_name="+"
    )
    queryId = models.ForeignKey(
        "DiscoveryQuery",
        on_delete=models.SET_NULL,
        db_column="queryId",
        related_name="+",
        null=True,
        blank=True,
    )
    title = models.TextField()
    url = models.TextField()
    snippet = models.TextField(null=True, blank=True)
    platform = models.TextField(null=True, blank=True)
    sourceType = models.TextField(default="unknown")
    relevanceScore = models.FloatField(null=True, blank=True)
    selected = models.BooleanField(default=False)
    extracted = models.BooleanField(default=False)
    createdAt = models.DateTimeField(default=timezone.now)
    updatedAt = models.DateTimeField(default=timezone.now)

    class Meta:
        db_table = "DiscoveredSource"
        indexes: ClassVar[list] = [
            models.Index(fields=["projectId", "selected"]),
            models.Index(fields=["projectId", "queryId"]),
        ]


class SearchDemandSignal(models.Model):
    id = models.TextField(primary_key=True, default=new_id)
    projectId = models.ForeignKey(
        "Project", on_delete=models.CASCADE, db_column="projectId", related_name="+"
    )
    keyword = models.TextField()
    intent = models.TextField(null=True, blank=True)
    strength = models.TextField(null=True, blank=True)
    source = models.TextField(null=True, blank=True)
    evidence = models.TextField(null=True, blank=True)
    createdAt = models.DateTimeField(default=timezone.now)

    class Meta:
        db_table = "SearchDemandSignal"
        indexes: ClassVar[list] = [models.Index(fields=["projectId", "createdAt"])]


class ExtractedContent(models.Model):
    id = models.TextField(primary_key=True, default=new_id)
    projectId = models.ForeignKey(
        "Project", on_delete=models.CASCADE, db_column="projectId", related_name="+"
    )
    discoveredSourceId = models.ForeignKey(
        "DiscoveredSource",
        on_delete=models.CASCADE,
        db_column="discoveredSourceId",
        related_name="+",
    )
    title = models.TextField(null=True, blank=True)
    url = models.TextField()
    content = models.TextField()
    format = models.TextField(default="markdown")
    provider = models.TextField(default="firecrawl")
    metadata = models.TextField(null=True, blank=True)
    createdAt = models.DateTimeField(default=timezone.now)

    class Meta:
        db_table = "ExtractedContent"
        indexes: ClassVar[list] = [
            models.Index(fields=["projectId", "createdAt"]),
            models.Index(fields=["discoveredSourceId"]),
        ]


class AlternativeSignal(models.Model):
    id = models.TextField(primary_key=True, default=new_id)
    projectId = models.ForeignKey(
        "Project", on_delete=models.CASCADE, db_column="projectId", related_name="+"
    )
    sourceId = models.TextField(null=True, blank=True)
    description = models.TextField()
    toolOrMethod = models.TextField(null=True, blank=True)
    painLevel = models.TextField(null=True, blank=True)
    evidence = models.TextField(null=True, blank=True)
    createdAt = models.DateTimeField(default=timezone.now)

    class Meta:
        db_table = "AlternativeSignal"
        indexes: ClassVar[list] = [models.Index(fields=["projectId", "createdAt"])]


class ValidationRun(models.Model):
    id = models.TextField(primary_key=True, default=new_id)
    projectId = models.ForeignKey(
        "Project", on_delete=models.CASCADE, db_column="projectId", related_name="+"
    )
    status = models.TextField(default="pending")
    currentStage = models.TextField(default="planning")
    objective = models.TextField()
    githubRepoUrl = models.TextField(null=True, blank=True)
    config = models.TextField(default="{}")
    result = models.TextField(null=True, blank=True)
    error = models.TextField(null=True, blank=True)
    approvalStatus = models.TextField(default="not_requested")
    engineVersion = models.IntegerField(default=1)
    researchState = models.TextField(default="{}")
    leaseToken = models.TextField(null=True, blank=True)
    serverAdvance = models.BooleanField(default=True)
    leaseUntil = models.DateTimeField(null=True, blank=True)
    lastServerTickAt = models.DateTimeField(null=True, blank=True)
    startedAt = models.DateTimeField(null=True, blank=True)
    completedAt = models.DateTimeField(null=True, blank=True)
    createdAt = models.DateTimeField(default=timezone.now)
    updatedAt = models.DateTimeField(default=timezone.now)

    class Meta:
        db_table = "ValidationRun"
        indexes: ClassVar[list] = [
            models.Index(fields=["status", "serverAdvance", "leaseUntil"])
        ]


class ResearchPlan(models.Model):
    id = models.TextField(primary_key=True, default=new_id)
    runId = models.ForeignKey(
        "ValidationRun", on_delete=models.CASCADE, db_column="runId", related_name="+"
    )
    revision = models.IntegerField()
    version = models.IntegerField()
    data = models.TextField()
    approvedAt = models.DateTimeField(null=True, blank=True)
    createdAt = models.DateTimeField(default=timezone.now)

    class Meta:
        db_table = "ResearchPlan"
        unique_together = (("runId", "revision", "version"),)


class ResearchTask(models.Model):
    id = models.TextField(primary_key=True, default=new_id)
    runId = models.ForeignKey(
        "ValidationRun", on_delete=models.CASCADE, db_column="runId", related_name="+"
    )
    revision = models.IntegerField()
    taskKey = models.TextField()
    spec = models.TextField()
    round = models.IntegerField(default=1)
    status = models.TextField(default="pending")
    attempts = models.IntegerField(default=0)
    result = models.TextField(null=True, blank=True)
    error = models.TextField(null=True, blank=True)
    nextAttemptAt = models.DateTimeField(null=True, blank=True)
    startedAt = models.DateTimeField(null=True, blank=True)
    completedAt = models.DateTimeField(null=True, blank=True)
    createdAt = models.DateTimeField(default=timezone.now)
    updatedAt = models.DateTimeField(default=timezone.now)

    class Meta:
        db_table = "ResearchTask"
        unique_together = (("runId", "revision", "taskKey"),)
        indexes: ClassVar[list] = [models.Index(fields=["runId", "revision", "status"])]


class ResearchEvidence(models.Model):
    id = models.TextField(primary_key=True, default=new_id)
    runId = models.ForeignKey(
        "ValidationRun", on_delete=models.CASCADE, db_column="runId", related_name="+"
    )
    revision = models.IntegerField()
    dedupeKey = models.TextField()
    contentHash = models.TextField()
    independentKey = models.TextField()
    sourceId = models.TextField()
    kind = models.TextField()
    url = models.TextField()
    data = models.TextField()
    hypothesisIds = models.TextField(default="[]")
    createdAt = models.DateTimeField(default=timezone.now)

    class Meta:
        db_table = "ResearchEvidence"
        unique_together = (("runId", "revision", "dedupeKey"),)
        indexes: ClassVar[list] = [
            models.Index(fields=["runId", "revision", "contentHash"])
        ]


class ResearchEvaluation(models.Model):
    id = models.TextField(primary_key=True, default=new_id)
    runId = models.ForeignKey(
        "ValidationRun", on_delete=models.CASCADE, db_column="runId", related_name="+"
    )
    revision = models.IntegerField()
    round = models.IntegerField()
    data = models.TextField()
    newEvidenceCount = models.IntegerField()
    createdAt = models.DateTimeField(default=timezone.now)

    class Meta:
        db_table = "ResearchEvaluation"
        unique_together = (("runId", "revision", "round"),)


class ResearchSnapshot(models.Model):
    id = models.TextField(primary_key=True, default=new_id)
    runId = models.ForeignKey(
        "ValidationRun", on_delete=models.CASCADE, db_column="runId", related_name="+"
    )
    revision = models.IntegerField()
    plan = models.TextField()
    evidence = models.TextField()
    evaluation = models.TextField()
    report = models.TextField()
    artifacts = models.TextField(null=True, blank=True)
    approvedAt = models.DateTimeField(null=True, blank=True)
    createdAt = models.DateTimeField(default=timezone.now)

    class Meta:
        db_table = "ResearchSnapshot"
        unique_together = (("runId", "revision"),)


class ResearchUsage(models.Model):
    id = models.TextField(primary_key=True, default=new_id)
    runId = models.ForeignKey(
        "ValidationRun", on_delete=models.CASCADE, db_column="runId", related_name="+"
    )
    revision = models.IntegerField()
    purpose = models.TextField()
    model = models.TextField()
    inputTokens = models.IntegerField(null=True, blank=True)
    outputTokens = models.IntegerField(null=True, blank=True)
    totalTokens = models.IntegerField(null=True, blank=True)
    durationMs = models.IntegerField()
    estimatedCostUsd = models.FloatField(null=True, blank=True)
    status = models.TextField()
    createdAt = models.DateTimeField(default=timezone.now)

    class Meta:
        db_table = "ResearchUsage"
        indexes: ClassVar[list] = [models.Index(fields=["runId", "revision"])]


class ResearchClaimV3(models.Model):
    id = models.TextField(primary_key=True, default=new_id)
    runId = models.TextField()
    revision = models.IntegerField()
    hypothesisId = models.TextField()
    language = models.TextField()
    region = models.TextField(null=True, blank=True)
    semanticKey = models.TextField()
    statement = models.TextField()
    data = models.TextField()
    createdAt = models.DateTimeField(default=timezone.now)

    class Meta:
        db_table = "ResearchClaimV3"
        unique_together = (
            ("runId", "revision", "hypothesisId", "language", "semanticKey"),
        )
        indexes: ClassVar[list] = [models.Index(fields=["runId", "revision"])]


class ResearchProcessedEvidenceV3(models.Model):
    id = models.TextField(primary_key=True, default=new_id)
    runId = models.TextField()
    revision = models.IntegerField()
    evidenceId = models.TextField()
    createdAt = models.DateTimeField(default=timezone.now)

    class Meta:
        db_table = "ResearchProcessedEvidenceV3"
        unique_together = (("runId", "revision", "evidenceId"),)


class ResearchGapV3(models.Model):
    id = models.TextField(primary_key=True, default=new_id)
    runId = models.TextField()
    revision = models.IntegerField()
    gapKey = models.TextField()
    hypothesisId = models.TextField()
    kind = models.TextField()
    language = models.TextField()
    region = models.TextField(null=True, blank=True)
    status = models.TextField(default="open")
    data = models.TextField()
    updatedAt = models.DateTimeField(default=timezone.now)

    class Meta:
        db_table = "ResearchGapV3"
        unique_together = (("runId", "revision", "gapKey"),)


class CollectionCheckpointV3(models.Model):
    id = models.TextField(primary_key=True, default=new_id)
    runId = models.TextField()
    revision = models.IntegerField()
    taskKey = models.TextField()
    sourceId = models.TextField()
    request = models.TextField()
    state = models.TextField()
    status = models.TextField(default="available")
    pagesRead = models.IntegerField(default=1)
    createdAt = models.DateTimeField(default=timezone.now)
    updatedAt = models.DateTimeField(default=timezone.now)

    class Meta:
        db_table = "CollectionCheckpointV3"
        unique_together = (("runId", "revision", "taskKey"),)
        indexes: ClassVar[list] = [models.Index(fields=["runId", "revision", "status"])]


class ResearchCorrectionV3(models.Model):
    id = models.TextField(primary_key=True, default=new_id)
    runId = models.TextField()
    revision = models.IntegerField()
    baseSnapshotId = models.TextField()
    version = models.IntegerField(default=1)
    data = models.TextField()
    status = models.TextField(default="draft")
    operationKey = models.TextField()
    appliedRevision = models.IntegerField(null=True, blank=True)
    createdAt = models.DateTimeField(default=timezone.now)
    updatedAt = models.DateTimeField(default=timezone.now)

    class Meta:
        db_table = "ResearchCorrectionV3"
        unique_together = (("runId", "operationKey"),)


class ResearchExperimentV3(models.Model):
    id = models.TextField(primary_key=True, default=new_id)
    runId = models.TextField()
    revision = models.IntegerField()
    version = models.IntegerField(default=1)
    data = models.TextField()
    status = models.TextField(default="draft")
    createdAt = models.DateTimeField(default=timezone.now)
    updatedAt = models.DateTimeField(default=timezone.now)

    class Meta:
        db_table = "ResearchExperimentV3"
        indexes: ClassVar[list] = [models.Index(fields=["runId", "revision"])]


class ResearchExperimentResultV3(models.Model):
    id = models.TextField(primary_key=True, default=new_id)
    experimentId = models.TextField()
    runId = models.TextField()
    revision = models.IntegerField()
    experimentVersion = models.IntegerField()
    kind = models.TextField()
    data = models.TextField()
    operationKey = models.TextField()
    appliedRevision = models.IntegerField(null=True, blank=True)
    createdAt = models.DateTimeField(default=timezone.now)

    class Meta:
        db_table = "ResearchExperimentResultV3"
        unique_together = (("experimentId", "operationKey"),)


class ResearchExperimentVersionV3(models.Model):
    id = models.TextField(primary_key=True, default=new_id)
    experimentId = models.TextField()
    runId = models.TextField()
    revision = models.IntegerField()
    version = models.IntegerField()
    data = models.TextField()
    status = models.TextField(default="draft")
    thresholdsConfirmedAt = models.DateTimeField(null=True, blank=True)
    createdAt = models.DateTimeField(default=timezone.now)

    class Meta:
        db_table = "ResearchExperimentVersionV3"
        unique_together = (("experimentId", "version"),)
        indexes: ClassVar[list] = [models.Index(fields=["runId", "revision"])]


class ResearchRevisionV3(models.Model):
    id = models.TextField(primary_key=True, default=new_id)
    runId = models.TextField()
    revision = models.IntegerField()
    parentRevision = models.IntegerField(null=True, blank=True)
    baseSnapshotId = models.TextField(null=True, blank=True)
    kind = models.TextField()
    changedHypothesisIds = models.TextField(default="[]")
    data = models.TextField(default="{}")
    createdAt = models.DateTimeField(default=timezone.now)

    class Meta:
        db_table = "ResearchRevisionV3"
        unique_together = (("runId", "revision"),)


class AgentStep(models.Model):
    id = models.TextField(primary_key=True, default=new_id)
    runId = models.ForeignKey(
        "ValidationRun", on_delete=models.CASCADE, db_column="runId", related_name="+"
    )
    sequence = models.IntegerField()
    stage = models.TextField()
    tool = models.TextField()
    status = models.TextField(default="pending")
    input = models.TextField(default="{}")
    output = models.TextField(null=True, blank=True)
    error = models.TextField(null=True, blank=True)
    retryCount = models.IntegerField(default=0)
    startedAt = models.DateTimeField(null=True, blank=True)
    completedAt = models.DateTimeField(null=True, blank=True)
    createdAt = models.DateTimeField(default=timezone.now)
    updatedAt = models.DateTimeField(default=timezone.now)

    class Meta:
        db_table = "AgentStep"
        unique_together = (("runId", "sequence"),)
        indexes: ClassVar[list] = [models.Index(fields=["runId", "status"])]


class AgentDecision(models.Model):
    id = models.TextField(primary_key=True, default=new_id)
    runId = models.ForeignKey(
        "ValidationRun", on_delete=models.CASCADE, db_column="runId", related_name="+"
    )
    decision = models.TextField()
    rationale = models.TextField()
    confidence = models.TextField(null=True, blank=True)
    evidenceIds = models.TextField(default="[]")
    requiresApproval = models.BooleanField(default=False)
    createdAt = models.DateTimeField(default=timezone.now)

    class Meta:
        db_table = "AgentDecision"
        indexes: ClassVar[list] = [models.Index(fields=["runId", "createdAt"])]


class ResearchDocument(models.Model):
    id = models.TextField(primary_key=True, default=new_id)
    userId = models.TextField()
    originProjectId = models.TextField(null=True, blank=True)
    originKey = models.TextField()
    sourceUrl = models.TextField()
    visibility = models.TextField(default="private")
    kind = models.TextField(default="evidence")
    currentVersionId = models.TextField(null=True, blank=True)
    revision = models.IntegerField(default=1)
    deletedAt = models.DateTimeField(null=True, blank=True)
    createdAt = models.DateTimeField(default=timezone.now)
    updatedAt = models.DateTimeField(default=timezone.now)

    class Meta:
        db_table = "ResearchDocument"
        unique_together = (("userId", "originKey"),)
        indexes: ClassVar[list] = [models.Index(fields=["userId", "originProjectId"])]


class ResearchDocumentVersion(models.Model):
    id = models.TextField(primary_key=True, default=new_id)
    documentId = models.ForeignKey(
        "ResearchDocument",
        on_delete=models.CASCADE,
        db_column="documentId",
        related_name="+",
    )
    contentHash = models.TextField()
    data = models.TextField()
    createdAt = models.DateTimeField(default=timezone.now)

    class Meta:
        db_table = "ResearchDocumentVersion"
        unique_together = (("documentId", "contentHash"),)


class ResearchEvidenceLink(models.Model):
    id = models.TextField(primary_key=True, default=new_id)
    versionId = models.ForeignKey(
        "ResearchDocumentVersion",
        on_delete=models.CASCADE,
        db_column="versionId",
        related_name="+",
    )
    evidenceId = models.TextField(unique=True)
    projectId = models.TextField()
    createdAt = models.DateTimeField(default=timezone.now)

    class Meta:
        db_table = "ResearchEvidenceLink"
        indexes: ClassVar[list] = [models.Index(fields=["versionId"])]


class ResearchProjectGroup(models.Model):
    id = models.TextField(primary_key=True, default=new_id)
    userId = models.TextField()
    name = models.TextField()
    revision = models.IntegerField(default=1)
    createdAt = models.DateTimeField(default=timezone.now)
    updatedAt = models.DateTimeField(default=timezone.now)

    class Meta:
        db_table = "ResearchProjectGroup"
        indexes: ClassVar[list] = [models.Index(fields=["userId"])]


class ResearchGroupMembership(models.Model):
    id = models.TextField(primary_key=True, default=new_id)
    userId = models.TextField()
    projectId = models.TextField(unique=True)
    groupId = models.TextField(null=True, blank=True)
    revision = models.IntegerField(default=1)
    updatedAt = models.DateTimeField(default=timezone.now)

    class Meta:
        db_table = "ResearchGroupMembership"
        indexes: ClassVar[list] = [models.Index(fields=["userId", "groupId"])]


class ResearchMemoryGrant(models.Model):
    id = models.TextField(primary_key=True, default=new_id)
    userId = models.TextField()
    documentId = models.ForeignKey(
        "ResearchDocument",
        on_delete=models.CASCADE,
        db_column="documentId",
        related_name="+",
    )
    groupId = models.ForeignKey(
        "ResearchProjectGroup",
        on_delete=models.CASCADE,
        db_column="groupId",
        related_name="+",
    )
    explicitPrivate = models.BooleanField(default=False)
    revision = models.IntegerField(default=1)
    revokedAt = models.DateTimeField(null=True, blank=True)
    createdAt = models.DateTimeField(default=timezone.now)
    updatedAt = models.DateTimeField(default=timezone.now)

    class Meta:
        db_table = "ResearchMemoryGrant"
        unique_together = (("documentId", "groupId"),)
        indexes: ClassVar[list] = [
            models.Index(fields=["userId", "groupId", "revokedAt"])
        ]


class ResearchPreference(models.Model):
    id = models.TextField(primary_key=True, default=new_id)
    userId = models.TextField()
    groupId = models.TextField()
    kind = models.TextField()
    text = models.TextField()
    confirmedAt = models.DateTimeField()
    revision = models.IntegerField(default=1)
    revokedAt = models.DateTimeField(null=True, blank=True)
    createdAt = models.DateTimeField(default=timezone.now)
    updatedAt = models.DateTimeField(default=timezone.now)

    class Meta:
        db_table = "ResearchPreference"
        indexes: ClassVar[list] = [
            models.Index(fields=["userId", "groupId", "revokedAt"])
        ]


class ResearchMemoryUsage(models.Model):
    id = models.TextField(primary_key=True, default=new_id)
    userId = models.TextField()
    documentId = models.TextField()
    versionId = models.TextField()
    targetProjectId = models.TextField()
    runId = models.TextField(null=True, blank=True)
    rationale = models.TextField()
    createdAt = models.DateTimeField(default=timezone.now)

    class Meta:
        db_table = "ResearchMemoryUsage"
        indexes: ClassVar[list] = [
            models.Index(fields=["documentId", "targetProjectId"])
        ]


class ResearchMemoryOperation(models.Model):
    id = models.TextField(primary_key=True, default=new_id)
    userId = models.TextField()
    scope = models.TextField()
    key = models.TextField()
    requestHash = models.TextField()
    result = models.TextField()
    createdAt = models.DateTimeField(default=timezone.now)

    class Meta:
        db_table = "ResearchMemoryOperation"
        unique_together = (("userId", "scope", "key"),)


class ResearchMemoryAudit(models.Model):
    id = models.TextField(primary_key=True, default=new_id)
    userId = models.TextField()
    action = models.TextField()
    targetId = models.TextField()
    data = models.TextField(default="{}")
    createdAt = models.DateTimeField(default=timezone.now)

    class Meta:
        db_table = "ResearchMemoryAudit"
        indexes: ClassVar[list] = [models.Index(fields=["userId", "targetId"])]


# Keep the research extensions in small modules while registering them with the
# existing core application and migration graph.
from .embedding_models import (  # noqa: F401
    EmbeddingSettings,
    ResearchEmbeddingBatch,
    ResearchEmbeddingChunk,
)
from .inquiry_models import (  # noqa: F401
    ResearchDerivedTask,
    ResearchInquiry,
    ResearchMission,
)
from .model_routing import ModelRoutingSettings  # noqa: F401
