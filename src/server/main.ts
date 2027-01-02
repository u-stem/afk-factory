import { Database } from "bun:sqlite";
import { existsSync, realpathSync } from "node:fs";
import {
  availableParallelism,
  constants,
  homedir,
  totalmem,
  userInfo,
} from "node:os";
import { dirname, join } from "node:path";

import { serve } from "bun";

import index from "@/client/index.html";
import { createAcknowledgeIssueChanges } from "@/server/application/acknowledge-issue-changes";
import { createAddGithubIssues } from "@/server/application/add-github-issues";
import { createAddGithubPullRequests } from "@/server/application/add-github-pull-requests";
import { createAddImprovementProposal } from "@/server/application/add-improvement-proposal";
import { createAddMcpWorkItem } from "@/server/application/add-mcp-work-item";
import { createAddMergedAudit } from "@/server/application/add-merged-audit";
import { createAddModelReview } from "@/server/application/add-model-review";
import { createAddProduct } from "@/server/application/add-product";
import { createAddProposalItems } from "@/server/application/add-proposal-items";
import { createAddRepository } from "@/server/application/add-repository";
import { createAddWorkItem } from "@/server/application/add-work-item";
import { createAddWorkItemWithImages } from "@/server/application/add-work-item-with-images";
import { createAgentGithubSessions } from "@/server/application/agent-github-sessions";
import { createAgentTelemetrySessions } from "@/server/application/agent-telemetry-sessions";
import { createAnswerQuestion } from "@/server/application/answer-question";
import { createApproveGateDocument } from "@/server/application/approve-gate-document";
import { createApprovePush } from "@/server/application/approve-push";
import { createAssistantSessions } from "@/server/application/assistant-sessions";
import { createAwayState } from "@/server/application/away-state";
import { createAwayReader } from "@/server/application/away-summary";
import { createBriefInputRequests } from "@/server/application/brief-input-requests";
import { createCachedCodexLogin } from "@/server/application/cached-codex-login";
import { createCachedLoginStatus } from "@/server/application/cached-login-status";
import { createCancelClosedIssueItems } from "@/server/application/cancel-closed-issue-items";
import { createCancelClosedPullRequestItems } from "@/server/application/cancel-closed-pull-request-items";
import { createCancelWorkItem } from "@/server/application/cancel-work-item";
import { carriedEntries } from "@/server/application/carried-entries";
import { createCheckIssueChanges } from "@/server/application/check-issue-changes";
import { createCheckLeftoverIssues } from "@/server/application/check-leftover-issues";
import { createCheckMcpWorkItemReadiness } from "@/server/application/check-mcp-work-item-readiness";
import { createCheckPushTarget } from "@/server/application/check-push-target";
import { createCheckRegisteredConfigs } from "@/server/application/check-registered-configs";
import { createCheckRegisteredExtensions } from "@/server/application/check-registered-extensions";
import { createCheckRepository } from "@/server/application/check-repository";
import { createCheckWorkItemReadiness } from "@/server/application/check-work-item-readiness";
import {
  createCiReviewHold,
  createQueuedReviewHold,
  createQueuedStartHold,
} from "@/server/application/ci-review-hold";
import { createCleanUpRuns } from "@/server/application/clean-up-runs";
import { createClearFactoryHold } from "@/server/application/clear-factory-hold";
import { createClearProductExtension } from "@/server/application/clear-product-extension";
import { createCloseAndCancelWorkItem } from "@/server/application/close-and-cancel-work-item";
import { createCloseAndRetryWorkItem } from "@/server/application/close-and-retry-work-item";
import { createCloseIssues } from "@/server/application/close-issues";
import { createCodexUsageStatus } from "@/server/application/codex-usage-status";
import { createCommentIntakeHolds } from "@/server/application/comment-intake-holds";
import { createCleanReviewCompletion } from "@/server/application/complete-clean-review";
import { createCompleteNoChange } from "@/server/application/complete-no-change";
import { createConfirmWorkItem } from "@/server/application/confirm-work-item";
import { conflictNeedsPerson } from "@/server/application/conflict-review-wait";
import { createContinueWorkItem } from "@/server/application/continue-work-item";
import { createCreateExtensionRepository } from "@/server/application/create-extension-repository";
import {
  createCiRepairsOf,
  createCurrentCiRepair,
} from "@/server/application/current-ci-repair";
import { createDecideLeftoverIssue } from "@/server/application/decide-leftover-issue";
import { createDeleteMcpWorkItem } from "@/server/application/delete-mcp-work-item";
import { createDeleteProduct } from "@/server/application/delete-product";
import { createDeleteScheduledCheck } from "@/server/application/delete-scheduled-check";
import { createDeleteWorkItem } from "@/server/application/delete-work-item";
import { createDockerCheck } from "@/server/application/docker-check";
import { createDockerUse } from "@/server/application/docker-use";
import { createDrawDesignOverviews } from "@/server/application/draw-design-overviews";
import { createDrawItemOverviews } from "@/server/application/draw-item-overviews";
import { createFactoryActivity } from "@/server/application/factory-activity";
import { createFactoryHold } from "@/server/application/factory-hold";
import { factoryStopsOf } from "@/server/application/factory-stops";
import { createFillCallTotals } from "@/server/application/fill-call-totals";
import { createFindingFixHolds } from "@/server/application/finding-fix-holds";
import { createFindingFixProgress } from "@/server/application/finding-fix-progress";
import { createFinishClosedPullRequestItems } from "@/server/application/finish-closed-pull-request-items";
import { createFinishReviewItemsOfPullRequest } from "@/server/application/finish-review-items-of-pull-request";
import { createFixRereviewWaits } from "@/server/application/fix-rereview-waits";
import { createGetAuditProposal } from "@/server/application/get-audit-proposal";
import { createGetAuditProposals } from "@/server/application/get-audit-proposals";
import { createGetDataLocation } from "@/server/application/get-data-location";
import { createGetDockerOverview } from "@/server/application/get-docker-overview";
import { createGetFactory } from "@/server/application/get-factory";
import {
  createGetMetrics,
  createGetSeriesMetrics,
} from "@/server/application/get-metrics";
import { createGetMetricsSeries } from "@/server/application/get-metrics-series";
import { createGetProduct } from "@/server/application/get-product";
import { createGetRepeatedFailures } from "@/server/application/get-repeated-failures";
import { createGetRunRepositories } from "@/server/application/get-run-repositories";
import { createGetRunSandbox } from "@/server/application/get-run-sandbox";
import { createGetWorkItem } from "@/server/application/get-work-item";
import { createGetWorkspaceUsage } from "@/server/application/get-workspace-usage";
import {
  createGithubIntakeStatus,
  createReadGithubNow,
} from "@/server/application/github-intake-status";
import { createHandOffReviewFindings } from "@/server/application/hand-off-review-findings";
import { createHeldCiChanges } from "@/server/application/held-ci-files";
import { createHideSupersededReviews } from "@/server/application/hide-superseded-reviews";
import { createHoldWorkItem } from "@/server/application/hold-work-item";
import { createInFlightWork } from "@/server/application/in-flight-work";
import { createIntakeRound } from "@/server/application/intake-round";
import { createIsMcpActionDone } from "@/server/application/is-mcp-action-done";
import { createJoinableStatus } from "@/server/application/join-conflict-resolution";
import { createListAllScheduledChecks } from "@/server/application/list-all-scheduled-checks";
import { createListCiFiles } from "@/server/application/list-ci-files";
import { createListFinishedWorkItems } from "@/server/application/list-finished-work-items";
import { createListFinishedWorks } from "@/server/application/list-finished-works";
import { createListLeftoverIssues } from "@/server/application/list-leftover-issues";
import { createListOpenMatches } from "@/server/application/list-open-matches";
import { createListProducts } from "@/server/application/list-products";
import { createListRepositoryCandidates } from "@/server/application/list-repository-candidates";
import { createListRepositorySetups } from "@/server/application/list-repository-setups";
import { createListRuns } from "@/server/application/list-runs";
import { createListScheduledChecks } from "@/server/application/list-scheduled-checks";
import { createListSettingChanges } from "@/server/application/list-setting-changes";
import { createListWorkItems } from "@/server/application/list-work-items";
import { createMakeDefectItems } from "@/server/application/make-defect-items";
import { createManagePhones } from "@/server/application/manage-phones";
import { createSavedFilters } from "@/server/application/manage-saved-filters";
import { createMoveWorkItem } from "@/server/application/move-work-item";
import { occupancyWaitOfFix } from "@/server/application/occupied-runs";
import { createOpenConfinement } from "@/server/application/open-confinement";
import { createOpenSandbox } from "@/server/application/open-sandbox";
import { createPauseInterruptedRuns } from "@/server/application/pause-interrupted-runs";
import { createPauseLostRuns } from "@/server/application/pause-lost-runs";
import { createPauseWorkItem } from "@/server/application/pause-work-item";
import {
  createStopResumes,
  livePausedRuns,
} from "@/server/application/paused-runs";
import { createPhoneAccess } from "@/server/application/phone-access";
import { createPhoneEntry } from "@/server/application/phone-entry";
import { createPhonePush } from "@/server/application/phone-push";
import { createPhoneRegistration } from "@/server/application/phone-registration";
import type { PhoneTunnel } from "@/server/application/ports/phone-tunnel";
import { createPostGithubReplies } from "@/server/application/post-github-replies";
import { createPostIssueNotices } from "@/server/application/post-issue-notices";
import { createPostPullRequestReviews } from "@/server/application/post-pull-request-reviews";
import { createProductExtensionChecks } from "@/server/application/product-extension-checks";
import { createPullRequestCi } from "@/server/application/pull-request-ci";
import { createPullRequestConflicts } from "@/server/application/pull-request-conflicts";
import { createPullRequestWaits } from "@/server/application/pull-request-waits";
import { createPurgeDeletedProducts } from "@/server/application/purge-deleted-products";
import { createPurgeDeletedWorkItems } from "@/server/application/purge-deleted-work-items";
import { createQueryBackoff } from "@/server/application/query-backoff";
import { createQueueAutoConflictResolution } from "@/server/application/queue-auto-conflict-resolution";
import { createReadAgentGithub } from "@/server/application/read-agent-github";
import { createReadCiFile } from "@/server/application/read-ci-file";
import { createReadDesignMockup } from "@/server/application/read-design-mockup";
import { createReadIssueImages } from "@/server/application/read-issue-images";
import { createReadOriginRequest } from "@/server/application/read-origin-request";
import { createReadRecording } from "@/server/application/read-recording";
import { createReadScreenshot } from "@/server/application/read-screenshot";
import { createReadScreenshotMockup } from "@/server/application/read-screenshot-mockup";
import { createReadWorkItemImage } from "@/server/application/read-work-item-image";
import { createReadWorkLog } from "@/server/application/read-work-log";
import { createReadWorkflowChanges } from "@/server/application/read-workflow-changes";
import { createReceiveGithubComments } from "@/server/application/receive-github-comments";
import { createRecentFinishedRuns } from "@/server/application/recent-finished-runs";
import { createRecheckProductExtension } from "@/server/application/recheck-product-extension";
import { createRecheckRepository } from "@/server/application/recheck-repository";
import { createRecordAgentTelemetry } from "@/server/application/record-agent-telemetry";
import { createRecordCiResult } from "@/server/application/record-ci-result";
import { createRecordCloseReason } from "@/server/application/record-close-reason";
import { createRecordServerStart } from "@/server/application/record-server-start";
import { createRedoGateDocument } from "@/server/application/redo-gate-document";
import { createRedoMockup } from "@/server/application/redo-mockup";
import { createRefreshConfig } from "@/server/application/refresh-config";
import { createRefreshScheduledChecks } from "@/server/application/refresh-scheduled-checks";
import { createReleaseMcpWorkItem } from "@/server/application/release-mcp-work-item";
import { createReleaseWorkItem } from "@/server/application/release-work-item";
import { createRemoveRepository } from "@/server/application/remove-repository";
import { createRemoveWorkItemImage } from "@/server/application/remove-work-item-image";
import { createRenameProduct } from "@/server/application/rename-product";
import { createRepairFailedCi } from "@/server/application/repair-failed-ci";
import { createRepositoryConfigs } from "@/server/application/repository-configs";
import {
  createRequestChanges,
  createRequestMcpChanges,
} from "@/server/application/request-changes";
import {
  createRequestConflictResolution,
  createRequestMcpConflictResolution,
} from "@/server/application/request-conflict-resolution";
import { createRequestMcpAudit } from "@/server/application/request-mcp-audit";
import { createRequestMergedAudit } from "@/server/application/request-merged-audit";
import { createRequestRereview } from "@/server/application/request-rereview";
import { createRequestReviewPost } from "@/server/application/request-review-post";
import { createRequestScheduledCheck } from "@/server/application/request-scheduled-check";
import { createResolveReviewOrigin } from "@/server/application/resolve-review-origin";
import { createResolveSettledReviewThreads } from "@/server/application/resolve-settled-review-threads";
import { createRestoreProduct } from "@/server/application/restore-product";
import { createRestoreRepository } from "@/server/application/restore-repository";
import { createRestoreWorkItem } from "@/server/application/restore-work-item";
import { createResumeWorkItem } from "@/server/application/resume-work-item";
import { createRetryWorkItem } from "@/server/application/retry-work-item";
import { createReturnFromAway } from "@/server/application/return-from-away";
import {
  createReadHeadChecks,
  createReviewCiWait,
} from "@/server/application/review-ci-wait";
import { createReviewResolutionHold } from "@/server/application/review-resolution-hold";
import { createReviewTextGate } from "@/server/application/review-text-gate";
import { createRouteWorkItemPatterns } from "@/server/application/route-work-item-patterns";
import { createRunControl, runFlowsIn } from "@/server/application/run-control";
import { createRunScheduledChecks } from "@/server/application/run-scheduled-checks";
import { createRunWorkItem } from "@/server/application/run-work-item";
import { createSaveScheduledCheck } from "@/server/application/save-scheduled-check";
import { createScreenPresence } from "@/server/application/screen-presence";
import { createSetFactoryHold } from "@/server/application/set-factory-hold";
import { createSetProductExtension } from "@/server/application/set-product-extension";
import { createSetProductIssueLabel } from "@/server/application/set-product-issue-label";
import { createSetProductRunLimits } from "@/server/application/set-product-run-limits";
import { createSignIn } from "@/server/application/sign-in";
import { createStartAway } from "@/server/application/start-away";
import { createStartBlocks } from "@/server/application/start-blocks";
import { automatedWorkIdle } from "@/server/application/start-conditions";
import { createStartFixRereviews } from "@/server/application/start-fix-rereviews";
import { createStartNextWorkItem } from "@/server/application/start-next-work-item";
import { createStartPullRequestRereviews } from "@/server/application/start-pull-request-rereviews";
import {
  createStartState,
  startedSomething,
} from "@/server/application/start-state";
import { createKeepAwake } from "@/server/application/stay-awake";
import { createSyncPullRequests } from "@/server/application/sync-pull-requests";
import { createTendSandboxes } from "@/server/application/tend-sandboxes";
import { createUncancelWorkItem } from "@/server/application/uncancel-work-item";
import { createFindUnhandedFindings } from "@/server/application/unhanded-findings";
import { createUpdateFactorySettings } from "@/server/application/update-factory-settings";
import { createUpdateRun } from "@/server/application/update-run";
import { createUpdateWorkItem } from "@/server/application/update-work-item";
import { createUseAssistantTools } from "@/server/application/use-assistant-tools";
import { createWatchDefaultBranchCi } from "@/server/application/watch-default-branch-ci";
import { createWatchInternalErrorSurge } from "@/server/application/watch-internal-error-surge";
import { createWatchMergedPullRequests } from "@/server/application/watch-merged-pull-requests";
import { createReleaseWatch } from "@/server/application/watch-release";
import { createWithdrawChangeRequest } from "@/server/application/withdraw-change-request";
import { createWorkItemAssembler } from "@/server/application/work-item-assembler";
import {
  createParentOf,
  createWorkItemLineage,
} from "@/server/application/work-item-lineage";
import { AGENT_GITHUB_PATH } from "@/server/domain/agent-github";
import { AGENT_TELEMETRY_PATH } from "@/server/domain/agent-telemetry";
import { APP_NAME } from "@/server/domain/app-name";
import { ASSISTANT_LIMITS } from "@/server/domain/assistant";
import { ASSISTANT_MCP_PATH } from "@/server/domain/assistant-tools";
import { EXTENSION_TEMPLATE_FILES } from "@/server/domain/extension-repository";
import { ISSUE_IMAGE_TIME_LIMITS } from "@/server/domain/issue-image";
import { localNamesOf } from "@/server/domain/local-names";
import { PHONE_NUMBER_DIGITS } from "@/server/domain/phone";
import { releaseVersionOf } from "@/server/domain/release-tag";
import { failurePurgeThreshold } from "@/server/domain/retention";
import { urlFrom } from "@/server/domain/run-place";
import { sandboxSizeOf } from "@/server/domain/sandbox-size";
import {
  SERVER_STOP_SIGNALS,
  type ServerStopSignal,
} from "@/server/domain/server-start";
import {
  accessKeyPath,
  ensureAccessKey,
  removeAccessKeyOnExit,
} from "@/server/infrastructure/access-key";
import {
  agentEnv,
  sandboxedAgentEnv,
} from "@/server/infrastructure/agent/agent-env";
import { createAssistantByModel } from "@/server/infrastructure/agent/assistant-by-model";
import { createAssistantRunner } from "@/server/infrastructure/agent/assistant-runner";
import { CI_DIAGNOSIS_FORMAT } from "@/server/infrastructure/agent/ci-diagnosis";
import { CLAIM_JUDGE_FORMAT } from "@/server/infrastructure/agent/claim-judge";
import { createClaudeLogin } from "@/server/infrastructure/agent/claude-login";
import { createClaudeRunner } from "@/server/infrastructure/agent/claude-runner";
import { createClaudeVersion } from "@/server/infrastructure/agent/claude-version";
import { createCodexAssistant } from "@/server/infrastructure/agent/codex-assistant";
import { createCodexLogin } from "@/server/infrastructure/agent/codex-login";
import { createCodexRunner } from "@/server/infrastructure/agent/codex-runner";
import { ENTRY_REPLIES_FORMAT } from "@/server/infrastructure/agent/entry-replies";
import {
  createExtensionStore,
  FACTORY_PR_TEMPLATE,
  FACTORY_SETUP_STAGE,
  FACTORY_STAGE,
  readRepositoryStage,
} from "@/server/infrastructure/agent/extension-files";
import { factoryMcpServers } from "@/server/infrastructure/agent/factory-mcp";
import { FINDING_ANSWERS_FORMAT } from "@/server/infrastructure/agent/finding-answers";
import { PATTERN_ROUTING_FORMAT } from "@/server/infrastructure/agent/pattern-routing";
import {
  PR_TEXT_FORMAT,
  SETUP_PR_TEXT_FORMAT,
} from "@/server/infrastructure/agent/pr-text";
import { readProductStage } from "@/server/infrastructure/agent/product-stage";
import { createRateLimitRecord } from "@/server/infrastructure/agent/rate-limit-record";
import { READINESS_FORMAT } from "@/server/infrastructure/agent/readiness";
import { createRunnerByModel } from "@/server/infrastructure/agent/runner-by-model";
import { UNSEEN_SCREENS_FORMAT } from "@/server/infrastructure/agent/unseen-screens";
import { createWorkLogReader } from "@/server/infrastructure/agent/work-log-reader";
import { createApplePushSender } from "@/server/infrastructure/apple-push-sender";
import { createBetterleaksScanner } from "@/server/infrastructure/betterleaks/betterleaks-scanner";
import { resolveBetterleaks } from "@/server/infrastructure/betterleaks/resolve-command";
import { createCaffeinateSleepGuard } from "@/server/infrastructure/caffeinate/caffeinate-sleep-guard";
import { createCliUpdateStarter } from "@/server/infrastructure/cli/cli-update-starter";
import { createCliUpdater } from "@/server/infrastructure/cli/cli-updater";
import { createLastUpdateFile } from "@/server/infrastructure/cli/last-update-file";
import {
  InvalidCliPathError,
  resolveReleaseWatch,
} from "@/server/infrastructure/cli/release-watch-config";
import { releaseWatchEnv } from "@/server/infrastructure/cli/release-watch-env";
import { createUpdateRecordFile } from "@/server/infrastructure/cli/update-record-file";
import { createConfinement } from "@/server/infrastructure/confinement/confinement";
import { readSystemTempFolders } from "@/server/infrastructure/confinement/system-temp-folders";
import { createConnectivity } from "@/server/infrastructure/connectivity";
import { countReturnedFailures } from "@/server/infrastructure/counted-port";
import {
  ensureFactoryDirs,
  resolveDataHome,
  resolveDevelopmentDataHome,
  resolveFactoryDirs,
} from "@/server/infrastructure/data-dir";
import { createDataLocationSource } from "@/server/infrastructure/data-location";
import {
  acquireDatabaseLock,
  DATA_LOCKED_EXIT_CODE,
  type DatabaseLock,
  DatabasePathChangedError,
  heldMessage,
  LockFileUnusableError,
  removeOwnHolderOf,
  writeHolderOrWarn,
} from "@/server/infrastructure/db/database-lock";
import { resolveDatabasePath } from "@/server/infrastructure/db/database-path";
import {
  type AppDatabase,
  MigrationMismatchError,
  openDatabase,
} from "@/server/infrastructure/db/open-database";
import { resetRefusalOnDisk } from "@/server/infrastructure/db/reset-target";
import { createSqliteAgentApiCallRepository } from "@/server/infrastructure/db/sqlite-agent-api-call-repository";
import { createSqliteAuditProposalLinkStore } from "@/server/infrastructure/db/sqlite-audit-proposal-link-store";
import { createSqliteAuditProposalStore } from "@/server/infrastructure/db/sqlite-audit-proposal-store";
import { createSqliteAwayHistory } from "@/server/infrastructure/db/sqlite-away-history";
import { createSqliteAwayPeriodRepository } from "@/server/infrastructure/db/sqlite-away-period-repository";
import { createSqliteChangeRequestRepository } from "@/server/infrastructure/db/sqlite-change-request-repository";
import { createSqliteCiRepairStore } from "@/server/infrastructure/db/sqlite-ci-repair-store";
import { createSqliteCommentIntakeStore } from "@/server/infrastructure/db/sqlite-comment-intake-store";
import { createSqliteDesignMockupRepository } from "@/server/infrastructure/db/sqlite-design-mockup-repository";
import { createSqliteDesignOverviewRepository } from "@/server/infrastructure/db/sqlite-design-overview-repository";
import { createSqliteDesignRedoRepository } from "@/server/infrastructure/db/sqlite-design-redo-repository";
import { createSqliteDesignRefutationRepository } from "@/server/infrastructure/db/sqlite-design-refutation-repository";
import { createSqliteFactorySettingsRepository } from "@/server/infrastructure/db/sqlite-factory-settings-repository";
import { createSqliteFindingFixStore } from "@/server/infrastructure/db/sqlite-finding-fix-store";
import { createSqliteFinishedWorkSource } from "@/server/infrastructure/db/sqlite-finished-work-source";
import { createSqliteFixRereviewStore } from "@/server/infrastructure/db/sqlite-fix-rereview-store";
import { createSqliteImprovementProposalStore } from "@/server/infrastructure/db/sqlite-improvement-proposal-store";
import { createSqliteInputRequestRepository } from "@/server/infrastructure/db/sqlite-input-request-repository";
import { createSqliteInternalErrorStore } from "@/server/infrastructure/db/sqlite-internal-error-store";
import { createSqliteInternalErrorSurgeStore } from "@/server/infrastructure/db/sqlite-internal-error-surge-store";
import { createSqliteIssueClosureStore } from "@/server/infrastructure/db/sqlite-issue-closure-store";
import { createSqliteIssueIntakeStore } from "@/server/infrastructure/db/sqlite-issue-intake-store";
import { createSqliteIssueLeftoverStore } from "@/server/infrastructure/db/sqlite-issue-leftover-store";
import { createSqliteItemOverviewRepository } from "@/server/infrastructure/db/sqlite-item-overview-repository";
import { createSqliteMergedAuditStore } from "@/server/infrastructure/db/sqlite-merged-audit-store";
import { createSqliteMetricsSource } from "@/server/infrastructure/db/sqlite-metrics-source";
import { createSqliteMockupRevisionRepository } from "@/server/infrastructure/db/sqlite-mockup-revision-repository";
import { createSqliteModelReviewStore } from "@/server/infrastructure/db/sqlite-model-review-store";
import { createSqliteMutationTestRepository } from "@/server/infrastructure/db/sqlite-mutation-test-repository";
import { createSqliteOpenMatchSource } from "@/server/infrastructure/db/sqlite-open-match-source";
import { createSqlitePhoneOwnerStore } from "@/server/infrastructure/db/sqlite-phone-owner-store";
import { createSqlitePhonePushStore } from "@/server/infrastructure/db/sqlite-phone-push-store";
import { createSqlitePhoneStore } from "@/server/infrastructure/db/sqlite-phone-store";
import { createSqlitePostMergeWatchStore } from "@/server/infrastructure/db/sqlite-post-merge-watch-store";
import { createSqlitePrClaimCheckRepository } from "@/server/infrastructure/db/sqlite-pr-claim-check-repository";
import { createSqlitePrePrReviewRepository } from "@/server/infrastructure/db/sqlite-pre-pr-review-repository";
import { createSqliteProductRepository } from "@/server/infrastructure/db/sqlite-product-repository";
import { createSqlitePullRequestIntakeStore } from "@/server/infrastructure/db/sqlite-pull-request-intake-store";
import { createSqlitePullRequestReviewStore } from "@/server/infrastructure/db/sqlite-pull-request-review-store";
import { createSqliteRepeatedFailureSource } from "@/server/infrastructure/db/sqlite-repeated-failure-source";
import { createSqliteReplyPostStore } from "@/server/infrastructure/db/sqlite-reply-post-store";
import { createSqliteRepositoryCandidateCache } from "@/server/infrastructure/db/sqlite-repository-candidate-cache";
import { createSqliteRequirementsRedoRepository } from "@/server/infrastructure/db/sqlite-requirements-redo-repository";
import { createSqliteReviewHandoffStore } from "@/server/infrastructure/db/sqlite-review-handoff-store";
import { createSqliteReviewPostStore } from "@/server/infrastructure/db/sqlite-review-post-store";
import { createSqliteReviewReaderRepository } from "@/server/infrastructure/db/sqlite-review-reader-repository";
import { createSqliteReviewReplyStore } from "@/server/infrastructure/db/sqlite-review-reply-store";
import { createSqliteReviewThreadResolveStore } from "@/server/infrastructure/db/sqlite-review-thread-resolve-store";
import { createSqliteRunCleanupRepository } from "@/server/infrastructure/db/sqlite-run-cleanup-repository";
import { createSqliteRunDesignRepository } from "@/server/infrastructure/db/sqlite-run-design-repository";
import { createSqliteRunLaunchRepository } from "@/server/infrastructure/db/sqlite-run-launch-repository";
import { createSqliteRunRecordingRepository } from "@/server/infrastructure/db/sqlite-run-recording-repository";
import { createSqliteRunRepository } from "@/server/infrastructure/db/sqlite-run-repository";
import { createSqliteRunRequirementsRepository } from "@/server/infrastructure/db/sqlite-run-requirements-repository";
import { createSqliteRunSandboxRecords } from "@/server/infrastructure/db/sqlite-run-sandbox-records";
import { createSqliteRunScreenshotsRepository } from "@/server/infrastructure/db/sqlite-run-screenshots-repository";
import { createSqliteRunSessionRepository } from "@/server/infrastructure/db/sqlite-run-session-repository";
import { createSqliteSavedFilterStore } from "@/server/infrastructure/db/sqlite-saved-filter-store";
import { createSqliteScheduledCheckProblemStore } from "@/server/infrastructure/db/sqlite-scheduled-check-problem-store";
import { createSqliteScheduledCheckRoundStore } from "@/server/infrastructure/db/sqlite-scheduled-check-round-store";
import { createSqliteScheduledCheckStore } from "@/server/infrastructure/db/sqlite-scheduled-check-store";
import { createSqliteServerStartStore } from "@/server/infrastructure/db/sqlite-server-start-store";
import { createSqliteSettingChangeRepository } from "@/server/infrastructure/db/sqlite-setting-change-repository";
import { createSqliteSupersededReviewStore } from "@/server/infrastructure/db/sqlite-superseded-review-store";
import { createSqliteUpdateStarts } from "@/server/infrastructure/db/sqlite-update-starts";
import { createSqliteWorkItemImageRepository } from "@/server/infrastructure/db/sqlite-work-item-image-repository";
import { createSqliteWorkItemRepository } from "@/server/infrastructure/db/sqlite-work-item-repository";
import { createSqliteWorkItemSplitRepository } from "@/server/infrastructure/db/sqlite-work-item-split-repository";
import { DESIGN_FORMAT } from "@/server/infrastructure/design-format";
import { DESIGN_MOCKUP_FORMAT } from "@/server/infrastructure/design-mockup-format";
import { DESIGN_OVERVIEW_FORMAT } from "@/server/infrastructure/design-overview-format";
import { DESIGN_REFUTATION_FORMAT } from "@/server/infrastructure/design-refutation-format";
import { createDocumentLibrary } from "@/server/infrastructure/document-library";
import { createErrorLog, logError } from "@/server/infrastructure/error-log";
import {
  createGhAdapters,
  type GhLimits,
} from "@/server/infrastructure/gh/gh-adapters";
import { ghLoginEnv } from "@/server/infrastructure/gh/gh-env";
import { createGhLoginLender } from "@/server/infrastructure/gh/gh-login-lender";
import { createGitExtensionTemplate } from "@/server/infrastructure/git/git-extension-template";
import {
  countTemplatePushFailures,
  GIT_FAILURE_JUDGES,
} from "@/server/infrastructure/git/git-returned-failures";
import { createGitWorkspace } from "@/server/infrastructure/git/git-workspace";
import { readServerVersion } from "@/server/infrastructure/git/server-version";
import {
  InvalidVersionOverrideError,
  resolveVersionOverride,
  VERSION_OVERRIDE_VARIABLE,
} from "@/server/infrastructure/git/version-override";
import { createGithubImageFetcher } from "@/server/infrastructure/github-image-fetcher";
import { INPUT_BRIEF_FORMAT } from "@/server/infrastructure/input-brief-format";
import { INVESTIGATION_REPORT_FORMAT } from "@/server/infrastructure/investigation-report";
import { ITEM_OVERVIEW_FORMAT } from "@/server/infrastructure/item-overview-format";
import {
  InvalidPortError,
  isAddressInUseError,
  PRODUCTION_PORT,
  resolveListenPort,
} from "@/server/infrastructure/listen-port";
import {
  createKeyedLock,
  createLock,
  limitWait,
} from "@/server/infrastructure/lock";
import { stampConsole } from "@/server/infrastructure/log-time";
import { readMachineNames } from "@/server/infrastructure/machine-names";
import { createPostTextPreparer } from "@/server/infrastructure/markdown/post-text-preparer";
import {
  imageAddressesOfRenderedHtml,
  markdownOfRenderedHtml,
} from "@/server/infrastructure/markdown/rendered-html";
import { createMutationReportFile } from "@/server/infrastructure/mutation-report";
import { createNpmRegistry } from "@/server/infrastructure/npm/npm-registry";
import { NPM_FAILURE_JUDGES } from "@/server/infrastructure/npm/npm-returned-failures";
import {
  InvalidRegistryUrlError,
  resolveRegistryUrl,
} from "@/server/infrastructure/npm/registry-url";
import { SEMVER_RANGES } from "@/server/infrastructure/npm/semver-range";
import { resolveOpenAccess } from "@/server/infrastructure/open-access";
import { readPackageVersion } from "@/server/infrastructure/package-version";
import {
  phoneSocketPath,
  preparePhoneSocket,
  sealPhoneSocket,
} from "@/server/infrastructure/phone-socket";
import {
  PRIVATE_TEMP_LEFTOVERS,
  privateTemp,
  usePrivateTemp,
} from "@/server/infrastructure/private-temp";
import { createProcessLedger } from "@/server/infrastructure/process/process-ledger";
import { createProcessRegistry } from "@/server/infrastructure/process/process-registry";
import {
  createPushIdentity,
  type PushIdentity,
  pushKeyPath,
} from "@/server/infrastructure/push-identity";
import { createRecordingFiles } from "@/server/infrastructure/recording-files";
import { replaceFile } from "@/server/infrastructure/replace-file";
import { parseRepoConfig } from "@/server/infrastructure/repo-config";
import { REQUIREMENTS_FORMAT } from "@/server/infrastructure/requirements-format";
import { REVIEW_COORDINATION_FORMAT } from "@/server/infrastructure/review-coordination";
import {
  REVIEW_REPORT_FORMAT,
  REVIEW_TRIAGE_FORMAT,
} from "@/server/infrastructure/review-report";
import { createRunFolders } from "@/server/infrastructure/run-folders";
import { createRunImageFiles } from "@/server/infrastructure/run-image-files";
import { createRunOutputs } from "@/server/infrastructure/run-outputs";
import { resolveSbxCommand } from "@/server/infrastructure/sandbox/sbx-command";
import { createSbxReadiness } from "@/server/infrastructure/sandbox/sbx-readiness";
import { createSbxSandbox } from "@/server/infrastructure/sandbox/sbx-sandbox";
import { createSbxTemplates } from "@/server/infrastructure/sandbox/sbx-templates";
import { createSbxTool } from "@/server/infrastructure/sandbox/sbx-tool";
import { createSbxUsageReader } from "@/server/infrastructure/sandbox/sbx-usage";
import { createScheduledCommandRunner } from "@/server/infrastructure/scheduled-command-runner";
import {
  clearScratchSpaces,
  createScratchSpaces,
} from "@/server/infrastructure/scratch-spaces";
import { createScreenshotFiles } from "@/server/infrastructure/screenshot-files";
import { createShellCommandRunner } from "@/server/infrastructure/shell-command-runner";
import { createSleepWatch } from "@/server/infrastructure/sleep-watch";
import { removeStaleFolders } from "@/server/infrastructure/stale-folders";
import {
  checkFormerDataHome,
  checkStartIsolation,
} from "@/server/infrastructure/start-isolation";
import { createStopMarks } from "@/server/infrastructure/stop-mark";
import { createSystemBrowser } from "@/server/infrastructure/system-browser";
import {
  InvalidOpenerPathError,
  resolveOpenerCommand,
} from "@/server/infrastructure/system-browser-config";
import { systemCalendar } from "@/server/infrastructure/system-calendar";
import { systemClock } from "@/server/infrastructure/system-clock";
import {
  phoneTunnelCommand,
  resolveTailscaleCommand,
} from "@/server/infrastructure/tailscale-command";
import { createTailscaleTunnel } from "@/server/infrastructure/tailscale-tunnel";
import {
  hashToken,
  randomDigits,
  randomToken,
  sameToken,
} from "@/server/infrastructure/tokens";
import {
  countUncaughtErrorsWith,
  reportUncaughtErrors,
} from "@/server/infrastructure/uncaught-errors";
import { uuidV7IdGenerator } from "@/server/infrastructure/uuid-v7-id-generator";
import {
  createRequestableWatcher,
  createWatcher,
  type WatcherGate,
} from "@/server/infrastructure/watcher";
import {
  runWatchersOnce,
  scheduleWatchers,
} from "@/server/infrastructure/watcher-schedule";
import { createWorkspaceMeter } from "@/server/infrastructure/workspace-usage";
import { createWorkspaceUsageFile } from "@/server/infrastructure/workspace-usage-file";
import { createAgentMcp } from "@/server/presentation/agent-mcp";
import { createAgentTelemetry } from "@/server/presentation/agent-telemetry";
import { createApi } from "@/server/presentation/api";
import type { ApiUseCases } from "@/server/presentation/api-use-cases";
import { createAssistantMcp } from "@/server/presentation/assistant-mcp";
import { createBodyLimit } from "@/server/presentation/body-limit";
import { createClientFiles } from "@/server/presentation/client-files";
import { createAnswerCompressor } from "@/server/presentation/compressed-answers";
import { createDiagramRoutes } from "@/server/presentation/diagram-routes";
import { jstPeriod } from "@/server/presentation/jst-date";
import { createMcp } from "@/server/presentation/mcp";
import { OAUTH_REFUSAL_ROUTES } from "@/server/presentation/oauth-refusal";
import { createPhoneApi } from "@/server/presentation/phone-api";
import { createPhoneStreams } from "@/server/presentation/phone-streams";
import { createPwaRoutes } from "@/server/presentation/pwa-routes";
import { MAX_IMAGE_REQUEST_BODY_BYTES } from "@/server/presentation/request-limits";
import { workFilter } from "@/server/presentation/schemas/work-filter";
import {
  gateOf,
  requirementsRunOf,
  unapprovedRequirementsOf,
} from "@/shared/gate-review";
import {
  enabledNotificationContent,
  phoneNotificationContent,
} from "@/shared/notification-content";
import {
  answersToSend,
  choiceBeyondDesign,
  questionsInPlay,
  startingChoice,
} from "@/shared/question-answers";

// ここから後に書くログの、すべての行に日時を付ける。起動を断る文にも付くよう、最初に包む。
// これより前の失敗(import できないファイルなど)は、Bun が直接書くので、日時が付かない。
stampConsole(console, globalThis, systemClock);
reportUncaughtErrors(process, globalThis);

// 日時の次に確かめる。DB もフォルダも、これより前には開かず、作らない。
// 本番モードで DB とデータのフォルダの片方だけを動かすと、試験用のつもりのサーバーが、本物の側に書く。
// 前の場所にデータが残ったまま始めると、空の DB と、ログインのないフォルダを、新しい場所に作る。
for (const check of [
  checkStartIsolation(process.env),
  checkFormerDataHome(resolveDataHome(process.env, homedir()), existsSync),
]) {
  if (check.ok) continue;
  console.error(check.message);
  process.exit(1);
}

const REPOSITORY_ROOT = join(import.meta.dir, "..", "..");
const packageVersion = await readPackageVersion(REPOSITORY_ROOT);

// 動かしているチェックアウトの版(コミットと、そのコミットを指すリリースのタグ)。起動のときに1度だけ読む。
// 読めなければ、どちらも null にして起動を続ける。`bun preview` と e2e だけが、決まった版を環境変数で渡す。
async function resolveServerVersionOrExit() {
  try {
    const override = resolveVersionOverride(process.env);
    if (override === undefined) {
      return await readServerVersion(REPOSITORY_ROOT, process.env);
    }
    // 本物の環境に値が残っていても気づけるよう、決まった版を使っていることを、1行残す。
    console.log(
      `The server version is fixed by ${VERSION_OVERRIDE_VARIABLE}: tag ${override.tag ?? "none"}, commit ${override.commit ?? "none"}`,
    );
    return override;
  } catch (error) {
    if (error instanceof InvalidVersionOverrideError) {
      console.error(error.message);
      process.exit(1);
    }
    throw error;
  }
}

const serverVersion = await resolveServerVersionOrExit();
// MCP の `initialize` には、タグがあれば、先頭の `v` を除いた版を、なければ `package.json` の版を載せる。どちらも `X.Y.Z` の形になる。
// `package.json` の版は、リリースで書き換えない。動いている版の正は、タグである。
const reportedVersion =
  (serverVersion.tag === null ? null : releaseVersionOf(serverVersion.tag)) ??
  packageVersion;

// bun --hot は main.ts を評価し直すが、globalThis は残る。
// 前の評価で開いた接続をここに置く。
// 新しい接続でルートを切り替えてから閉じる。閉じてから切り替えると、その間のリクエストが閉じた接続に届く。
// import.meta.hot は bun --hot のサーバー側では undefined なので使えない（Bun 1.5.0 で確認）。
const DATABASE_SLOT = Symbol.for(`${APP_NAME}.database`);

// 前の評価で始めた掃除の予定を止める関数を、ここに置く。
// 残すと、閉じた接続で掃除が走り続け、評価し直すたびに予定が増えるため。
const PURGE_SLOT = Symbol.for(`${APP_NAME}.purge`);

// 見張りと掃除の、間隔のタイマー。
const intervalTimers = { set: setInterval, clear: clearInterval };

// 削除から30日を過ぎた行を消す間隔。サーバーと DB は1つのプロセスなので、別のジョブは立てない。
const PURGE_INTERVAL_MS = 24 * 60 * 60 * 1000;
// 要らなくなった VM を見回る間隔。止まった VM が、メモリと数 GB のディスクを使い続けないようにする。
const TEND_SANDBOXES_INTERVAL_MS = 5 * 60 * 1000;

// 前の評価で始めた見張りを止め、その子のプロセス(エージェント、git、gh、設定のファイルに書いたコマンド)も止める関数を、ここに置く。
// 残すと、閉じた接続で着手が走り、評価し直すたびに見張りが増えるため。
const RUNNER_SLOT = Symbol.for(`${APP_NAME}.runner`);

// 動いている実行の流れの集まりを、ここに置く。
// 評価し直すと、前の評価の `registry.stopAll()` が、登録した子のプロセスをすべて SIGKILL で止める。起動した子のプロセスは、止まる。
// 止まらないのは、前の評価の流れ自身である。流れは、同じプロセスの中で、止める合図と子の失敗を受けて抜けるまで、動き続ける。
// 集まりを残して、新しい評価の `hasActive` が、その流れが抜けるまで true を返し、同じ worktree への再開を控えられるようにする。
const RUN_FLOWS_SLOT = Symbol.for(`${APP_NAME}.run-flows`);

// 終わりの合図を受ける関数を、もう置いたかの印。評価し直すたびに足すと、同じ合図を何度も受けるため。
const SIGNALS_SLOT = Symbol.for(`${APP_NAME}.signals`);

// このプロセスの起動の記録の ID を、ここに置く。評価し直しは起動ではないので、2つ目の行を足さないため。
const SERVER_START_SLOT = Symbol.for(`${APP_NAME}.server-start`);

// 終わりの記録を書く関数を、ここに置く。合図を受ける関数は1回だけ置くので、評価し直した後も、新しい保存先に書くため。
const SERVER_END_SLOT = Symbol.for(`${APP_NAME}.server-end`);

// デバイスの待ち受けを止める関数の置き場。評価し直したサーバーが、前の待ち受けを止めてから、同じソケットを使うため。
const PHONE_SERVER_SLOT = Symbol.for(`${APP_NAME}.phone-server`);

// 新しいリリースの見張りを呼ぶ間隔。起動のときにも、1回流す。
// 確かめる間隔(5分)と、失敗の後に取り直す間隔は、ユースケースが決める(`nextUpdateCheckDelayMs`)。時刻が来るまで、呼んでも何もしない。
const RELEASE_WATCH_TICK_MS = 60 * 1000;

// 画面から始めた更新の見張りを呼ぶ間隔。予約の間、止めを延ばし(30秒)、動いている作業が終わったら更新を始める。
// 読むのは、メモリと、小さな記録のファイルだけである。
const UPDATE_RUN_TICK_MS = 5 * 1000;

// 更新を始める登録(`afktory update --background`)を諦めるまでの時間。登録だけを行い、更新そのものは待たない。
const UPDATE_START_TIMEOUT_MS = 30 * 1000;

// 新しいリリースの確かめを諦めるまでの時間。子の CLI が、取得(90秒)と gh の問い合わせを待つ長さに、余裕を足す。
// 更新の準備が、動いている処理の終わりを待つ間(最長30秒)に、長く掛からないよう、これより長くしない。
const RELEASE_CHECK_TIMEOUT_MS = 2 * 60 * 1000;

// 次のタスクに着手できるかを調べる間隔。着手しないときは、DB と設定を読むだけで終わる。
const START_INTERVAL_MS = 15 * 1000;

// 確認待ちの PR の状態を、gh で調べる間隔。
// `gh event listen` は試験中の機能なので使わず、間隔ごとに調べる。
// 人がマージしてから、タスクが次の状態(マージ後の CI 待ちか完了)に移るまでの待ちは、この間隔で決まるので、短くする。
// 1回の回は、待つ PR のあるリポジトリごとに、GraphQL の問い合わせが1回である(`PullRequestHost.states`)。1時間では、リポジトリ1つにつき60回になる。
// 修正の実行が進行中か一時停止のタスクの PR も、同じ問い合わせに入れる(`sync-pull-requests.ts` の `listRevising`)。費用は、タスクの数ではなく、リポジトリの数で決まる。
const PULL_REQUEST_INTERVAL_MS = 60 * 1000;

// GitHub のコメントを、修正依頼として受け取る間隔。
// 受け取るのは、コメントを書いてから静かな時間(2分)が過ぎた後なので、短くしすぎても、その前には動かない。
const COMMENT_INTAKE_INTERVAL_MS = 60 * 1000;

// ラベルを付けた GitHub の Issue を、タスクとして足す間隔。
// Webhook は使わず、`gh search` も使わない(索引の遅れで、付けたばかりのラベルを見落とすため)。間隔ごとに、登録したリポジトリを読む。
const ISSUE_INTAKE_INTERVAL_MS = 5 * 60 * 1000;

// ラベルを付けた GitHub の PR を、レビューのタスクとして足す間隔。Issue と同じ考え方で、間隔ごとに読む。
const PULL_REQUEST_REVIEW_INTERVAL_MS = 5 * 60 * 1000;

// マージのコミットの CI を待つタスクを、見張る間隔。
// タスクは、CI が決まるまで完了にならないので、短くする。待つタスクがなければ、保存先を読むだけで、GitHub には問い合わせない。
// 待つタスクがある間は、リポジトリごとに、1分に1回の問い合わせである。
const POST_MERGE_INTERVAL_MS = 60 * 1000;

// 繰り返している失敗に、再発防止を足すかを調べる間隔。
// 再発防止のタスクは、30日の失敗を数え、1回に1件しか足さないので、1日に1回で足りる。
// 起動のときにも、1回流す。
const IMPROVEMENT_PROPOSAL_INTERVAL_MS = 24 * 60 * 60 * 1000;

// マージされた PR に、監査の調査のタスクを足すかを調べる間隔。
// 注意が必要な変更と、大きい変更の PR の監査は、1日の数を限らずに足すので、短い間隔で調べる。
// 1回に足すのは1件までで、抜き取りの数は、足した時刻の記録が、1日の数の上限(`auditDailySampleLimit`)に抑える。
// 起動のときにも、1回流す。起こし直しを重ねても、足した時刻の記録が、抜き取りの数を守る。
const MERGED_AUDIT_INTERVAL_MS = 60 * 60 * 1000;

// 初めて動いたモデルに、指示を見直すタスクを足すかを調べる間隔。
// 保存先を読むだけで、新しいモデルは急がないので、1時間に1回で足りる。
// 起動のときにも、1回流す。知らせ済みの名前は保存先に残るので、起こし直しても、同じモデルでは増えない。
const MODEL_REVIEW_INTERVAL_MS = 60 * 60 * 1000;

// 起動ごとの呼び出しの集計の、残りを埋める見張りの間隔。
// ふだんの起動は、終わったときに書く。残るのは、集計を足す前からの起動と、書けなかった起動だけなので、急がない。
// 起動のときにも、1回流す。1回で見る件数には上限があり、続きは次の回が見る(`createFillCallTotals`)。
const CALL_TOTALS_INTERVAL_MS = 60 * 1000;

// 内部エラーの急増を見る間隔。保存先を読むだけで、外には問い合わせない。
const INTERNAL_ERROR_SURGE_INTERVAL_MS = 60 * 1000;

// デバイスに送る人の出番を見る間隔。通知を入れたデバイスがなければ、保存先を1回読むだけで終わる。
const PHONE_PUSH_INTERVAL_MS = 15 * 1000;

// デバイスへの通知を1つ送り終えるまでの時間の上限。
const PHONE_PUSH_TIMEOUT_MS = 10 * 1000;

// 時刻の来た点検を流す見張りの間隔。流し方は分の単位で決めるので、1分ごとに見る。
// 時刻の来たものがなければ、保存先を読むだけで終わる。
// 起動のときにも、1回流す。前のプロセスが途中で終わった回のフォルダを、そこで片付ける。
const SCHEDULED_CHECK_INTERVAL_MS = 60 * 1000;

// 点検のあるリポジトリの、既定のブランチの CI が落ちたかを見る間隔。点検と同じコマンドで落ちていれば、その点検を、時刻を待たずに流す。
// CI は数分かかり、直すのにも時間がかかるので、Issue の取り込みと同じ間隔で足りる。
// 流せる点検がなければ、保存先を読むだけで、GitHub には問い合わせない。あれば、リポジトリごとに1回の問い合わせである。
const DEFAULT_BRANCH_CI_INTERVAL_MS = 5 * 60 * 1000;

// git のコマンドを1つ諦めるまでの時間。大きなリポジトリの最初の複製に間に合う長さにする。
const GIT_TIMEOUT_MS = 10 * 60 * 1000;

// push の前の秘密の値の走査を諦めるまでの時間。大きな変更のコミットを、すべて読み終えられる長さにする。
const LEAK_SCAN_TIMEOUT_MS = 5 * 60 * 1000;

// 着手の前に、betterleaks を起動できるかを確かめるのを諦めるまでの時間。
const LEAK_SCANNER_CHECK_TIMEOUT_MS = 10_000;

// テンプレートを push する git のコマンドを1つ諦めるまでの時間。テンプレートは数 KB なので、PR の push より短くてよい。
const TEMPLATE_PUSH_TIMEOUT_MS = 60_000;

// 1つの接続の値で、GitHub を読める回数の上限。利用者の API の回数(1時間に5,000回)を、1つの実行が使い切らないため。
// 1回の道具の呼び出しが使う API の回数は、決まっていない。gh が、コメントなどの続きのページを読むため。
const AGENT_GITHUB_CALL_LIMIT = 300;

// gh の時間と大きさの上限。どの ports がどの上限を受けるかは、`createGhAdapters` が決める。
const GH_LIMITS: GhLimits = {
  // gh で GitHub に1回問い合わせるのを諦めるまでの時間。登録、元に戻す、着手と再開の前の確かめと、初期設定の PR の CI の節で使う。
  // gh はネットワークを使い、数秒かかることがあるので、余裕を持たせる。
  // idleTimeout を外さない要求でも、1回分が収まるよう、Bun.serve の既定の idleTimeout(10秒)より短く保つ。
  // idleTimeout は処理中の要求にもかかり、超えると 503 の失敗の種類ではなく、接続の切断が返るため。
  timeoutMs: 8_000,
  // 着手の前に、gh のログインを確かめるのを諦めるまでの時間。
  // `gh auth status` は、トークンを確かめるのに GitHub と話すが、push ほどはかからない。
  loginTimeoutMs: 10_000,
  // PR の作成や状態の読み出しで、git の push と gh のコマンドを1つ諦めるまでの時間。
  // 見張りの中で動くので、API の `timeoutMs` と違い、Bun.serve の idleTimeout に縛られない。
  publishTimeoutMs: 2 * 60 * 1000,
  // 拡張リポジトリを新しく作る gh の上限。
  create: {
    // 作る操作は、時間切れでも GitHub に残りうるので、余裕を持たせる。
    // この要求は、Bun.serve の idleTimeout を外す(`needsNoIdleTimeout`)ので、`timeoutMs` より長くとれる。
    timeoutMs: 30_000,
    // gh が標準出力に出す、作ったリポジトリの URL の大きさの上限。
    maxStdoutBytes: 64 * 1024,
  },
  // 登録の候補の一覧を、gh で読むときの上限。
  list: {
    // すべてのページを合わせた長さ。
    // 大きな組織のメンバーは数百件のリポジトリを持ち、100件のページごとに1秒ほどかかるため、長くとる。
    // この要求だけは、Bun.serve の idleTimeout を外す(`createApi`)。
    timeoutMs: 60_000,
    // 読むページの数の上限。1ページ100件なので5,000件になる。
    // 1ページに1秒ほどかかるので、`timeoutMs` の中で読み切れる数にする。カーソルが終わらないときの歯止め。
    pageCap: 50,
  },
  // PR のコメントの印を、gh で読むときの上限。見張りの中で動くので、API の `timeoutMs` より長くとる。
  comments: {
    timeoutMs: 30_000,
    // コメントの印を読む回の数の上限。1回で会話、レビュー、スレッドの次の1ページずつを読む。
    // 超える PR は、読み切れないので、その回は見送る。
    pageCap: 10,
    // gh が標準出力に出す大きさの上限。想定外に大きな答えで、メモリを使い切らないため。
    maxStdoutBytes: 8 * 1024 * 1024,
  },
  // ラベルを付けた Issue を、gh で読むときの上限。見張りの中で動くので、API の `timeoutMs` より長くとる。
  issues: {
    // 1ページに30件の本文と、出来事と編集の記録を読むので、コメントの読み出しと同じ長さにする。
    timeoutMs: 30_000,
    // 読むページの数の上限。1ページ30件なので、1つのリポジトリとラベルの組で300件を読む。
    // 開いている Issue が続いても、更新が新しい順に読むので、付けたばかりの Issue は、この中に入る。
    pageCap: 10,
    // gh が標準出力に出す大きさの上限。1ページの本文は、30件で数 MB に収まる。想定外に大きな答えで、メモリを使い切らないため。
    maxStdoutBytes: 16 * 1024 * 1024,
  },
  // エージェントの道具が、PR と Issue を gh で読むときの上限。
  reader: {
    // エージェントが待つので、コメントの読み出しと同じ長さにする。
    timeoutMs: 30_000,
    // 大きな差分で、メモリを使い切らないため。超えた差分は、読めなかったものとして返す。
    maxStdoutBytes: 8 * 1024 * 1024,
  },
  // GitHub に返信を書くときの上限。見張りの中で動くので、API の `timeoutMs` より長くとる。
  replies: {
    timeoutMs: 60_000,
    // 返ってくるのは、書いたコメントの ID と URL だけなので、出力の上限は小さい。
    maxStdoutBytes: 64 * 1024,
  },
  // GitHub に、レビューを書くときと、書く前に読むときの上限。見張りの中で動くので、API の `timeoutMs` より長くとる。
  reviews: {
    // 差分は、100ファイルずつ読む。パッチを含むので、1ページで数 MB になりうる。超えた答えは、読めなかったものとして扱う。
    timeoutMs: 60_000,
    // 読むページの数の上限。1ページ100ファイルなので、1つの PR で1,000ファイルを読む。超えたファイルへの指摘は、本文に書く。
    pageCap: 10,
    maxStdoutBytes: 16 * 1024 * 1024,
  },
};

// npm のレジストリへの1回の問い合わせを待つ時間。本文を読み終えるまでを含む。
const NPM_REGISTRY_TIMEOUT_MS = 10_000;
// 追加した依存の確認と、レビューする PR が版を変えた依存の調べの、それぞれの、レジストリへの問い合わせ全体の期限。複製から読む git の読み出しは、含まない(git の時間切れだけで縛られる)。
// 期限までに終わらなかった問い合わせは、記録に「時間切れ」と書き、実行は止めない。
const DEPENDENCY_CHECK_DEADLINE_MS = 30_000;

// GitHub への返信を投稿する間隔。実行が終わった直後にも流す(`runSettled`)。
const REPLY_POST_INTERVAL_MS = 60 * 1000;

// 画面の応答で、claude と codex のログインを読むのを、それぞれ諦めるまでの時間。2つは並べて読む。
// Bun.serve の既定の idleTimeout(10秒)より短く保つ。同じ長さだと、claude か codex が遅いときに、応答ではなく接続の切断が返るため。
const API_LOGIN_TIMEOUT_MS = 5_000;
// データのフォルダの大きさを測る時間の上限。66万ファイルで約12秒かかり、実行が動いていると延びる。
// 画面は、待つ間も前に測れた値を出すので、長めにとる。超えたら諦める。
const WORKSPACE_USAGE_TIMEOUT_MS = 2 * 60_000;

// 画面に出すために、VM の一覧を読むのを待つ上限。画面が待つので、実行のときより短くする。
const SANDBOX_LIST_TIMEOUT_MS = 10_000;
// 画面に出すために、片付けか用意の途中の VM を待つ上限。用意には、10分かかることもある。
const SANDBOX_TURN_LIMIT_MS = 10_000;

const previous: unknown = Reflect.get(globalThis, DATABASE_SLOT);

function openOrExit(path: string): AppDatabase {
  // db:reset で作り直せる DB だけを使い捨てとみなす。退避するかと、作り直し方を示すかの両方に使う。
  // data/ の外は、本番モードでなくても普段使う DB でありうるので、使い捨てとみなさない。
  const disposable =
    resetRefusalOnDisk(process.env, REPOSITORY_ROOT, path) === undefined;
  try {
    return openDatabase(path, { backup: !disposable });
  } catch (error) {
    // 待ち受けを始める前に終える。壊れた DB や、適用漏れのまま動かさないため。
    // `loggableError` を通さず、例外をそのまま書く。
    // ここで失敗するのは、DB を開くこととマイグレーションで、例外の文に行の値は入らない。
    // 文(`no such column` など)が、原因の唯一の手がかりになる。
    console.error(`Failed to open the database at ${path}:`, error);
    // 使い捨ての DB なら、合わなくなったときに作り直し方を示す。黙って消しはしない。
    if (error instanceof MigrationMismatchError && disposable) {
      console.error(
        "The development database does not match the code's migrations. Recreate it with `bun run db:reset`.",
      );
    }
    process.exit(1);
  }
}

// ポートと HMR は同じ判定に従わせる。食い違うと、本番のポートで開発用の挙動が動いてしまう。
const development = process.env.NODE_ENV !== "production";

function resolvePortOrExit(): number {
  try {
    return resolveListenPort(process.env, development);
  } catch (error) {
    if (error instanceof InvalidPortError) {
      console.error(error.message);
      process.exit(1);
    }
    throw error;
  }
}

// DB を開く前に決める。ポートが誤りなら、DB に触れずに終える。
const port = resolvePortOrExit();

// npm のレジストリの URL。本物は公開のレジストリを使う。`bun preview` と e2e だけが、手元の偽のレジストリに差し替える。
function resolveRegistryUrlOrExit(): string | undefined {
  try {
    return resolveRegistryUrl(process.env);
  } catch (error) {
    if (error instanceof InvalidRegistryUrlError) {
      console.error(error.message);
      process.exit(1);
    }
    throw error;
  }
}

const registryUrl = resolveRegistryUrlOrExit();

// 新しい版の見張りを、動かすか、どの CLI で動かすか。本物のサービスは、チェックアウトの `bin/afktory` で動かす。
// 版を固定した見本と e2e のサーバーは、偽の CLI を渡されなければ動かさない(`resolveReleaseWatch`)。
function resolveReleaseWatchOrExit() {
  try {
    return resolveReleaseWatch(process.env, REPOSITORY_ROOT);
  } catch (error) {
    if (error instanceof InvalidCliPathError) {
      console.error(error.message);
      process.exit(1);
    }
    throw error;
  }
}

const releaseWatchConfig = resolveReleaseWatchOrExit();

// 画面をブラウザで開くコマンド。サインインで使う。版を固定した見本と e2e のサーバーは、偽のコマンドを渡されなければ開かない。
function resolveOpenerOrExit() {
  try {
    return resolveOpenerCommand(process.env, process.platform);
  } catch (error) {
    if (error instanceof InvalidOpenerPathError) {
      console.error(error.message);
      process.exit(1);
    }
    throw error;
  }
}

const openerCommand = resolveOpenerOrExit();

// API と MCP の入口は、アクセスキーを求める。求めないのは、見本の画面の開発モードだけである(`open-access.ts`)。
function resolveOpenAccessOrExit(): boolean {
  const result = resolveOpenAccess(process.env, development);
  if (!result.ok) {
    console.error(result.message);
    process.exit(1);
  }
  return result.open;
}

const openAccess = resolveOpenAccessOrExit();

// DB を開く前に、DB の鍵を取る。マイグレーション、退避、フォルダの作成と掃除、子のプロセスの後片づけ、実行の一時停止は、すべてこの後である。
// 鍵は、1つの DB を1つのサーバーだけが使うための、本当の守りである(`database-lock.ts`)。ポートは、守りにならない(`serveOrExit` を参照)。
// 設定の誤り(隔離、版、ポート、レジストリ)は、ここより前に断る。誤った起動が、DB の隣にファイルを作らないため。
const databasePath = resolveDatabasePath(
  process.env,
  REPOSITORY_ROOT,
  homedir(),
);

// 持ち主の情報。`listeningPort` は、待ち受けが決まるまでは、頼んだポートである。
function holderOf(listeningPort: number) {
  return {
    pid: process.pid,
    startedAt: new Date(Date.now() - process.uptime() * 1000).toISOString(),
    port: listeningPort,
    checkout: REPOSITORY_ROOT,
    tag: serverVersion.tag,
    commit: serverVersion.commit,
  };
}

// 終わるときに、持ち主の情報を消す関数を、もう置いたかの印。評価し直すたびに足すと、同じ後片づけを何度も行うため。
const HOLDER_CLEANUP_SLOT = Symbol.for(`${APP_NAME}.holder-cleanup`);

function takeDatabaseLockOrExit(path: string): DatabaseLock | undefined {
  try {
    const result = acquireDatabaseLock(globalThis, path);
    if (result.kind === "held") {
      console.error(
        heldMessage(path, result.holder, "This server did not start."),
      );
      // 一般の失敗(1)と見分けられるよう、決まった終了コードで終える。
      process.exit(DATA_LOCKED_EXIT_CODE);
    }
    if (result.kind === "in-memory") return undefined;
    // 鍵を取った後の終わり方は、どれも(ポートが使用中、DB を開けない、合図)、自分の持ち主の情報を消す。
    // 死んだ pid を残さないためで、消すのは自分のものだけである。SIGKILL では消えないが、読む側が pid の生死を確かめる。
    if (Reflect.get(globalThis, HOLDER_CLEANUP_SLOT) !== true) {
      Reflect.set(globalThis, HOLDER_CLEANUP_SLOT, true);
      process.on("exit", () => {
        removeOwnHolderOf(globalThis);
      });
    }
    // 持ち主は、評価し直すたびに書き直す。版は、評価し直しの間に変わりうる。書けなくても、起動は止めない。
    writeHolderOrWarn(result.lock, holderOf(port), console.warn);
    return result.lock;
  } catch (error) {
    if (
      error instanceof DatabasePathChangedError ||
      error instanceof LockFileUnusableError
    ) {
      console.error(error.message);
    } else {
      console.error(
        `Failed to take the database lock for ${path}: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
    process.exit(1);
  }
}

const databaseLock = takeDatabaseLockOrExit(databasePath);

// このサーバーのアクセスキー。待ち受けを始める前か、直後に、下で読む。
let accessKey: string | undefined;

// アクセスキーは、待ち受けのポートごとに持つ(`access-key.ts`)。作れなければ、起動を止める。
function prepareAccessKeyOrExit(listeningPort: number): void {
  const path = accessKeyPath(
    resolveDataHome(process.env, homedir()),
    listeningPort,
  );
  try {
    accessKey = ensureAccessKey(path);
  } catch (error) {
    console.error(
      `Failed to prepare the access key at ${path}: ${error instanceof Error ? error.message : String(error)}`,
    );
    process.exit(1);
  }
  if (port === 0) removeKeyOnExit(path);
}

// `PORT=0` のポートは起動のたびに変わるので、鍵は終わるときに消す。
function removeKeyOnExit(path: string): void {
  removeAccessKeyOnExit(globalThis, path, (listener) => {
    process.on("exit", listener);
  });
}

let pushIdentity: PushIdentity | undefined;

// デバイスに通知を送る、この Mac の名乗り。鍵のファイルがなければ作る。形と権限は、アクセスキーと同じである。
function pushIdentityOf(listeningPort: number): PushIdentity {
  if (pushIdentity !== undefined) return pushIdentity;
  const path = pushKeyPath(
    resolveDataHome(process.env, homedir()),
    listeningPort,
  );
  pushIdentity = createPushIdentity(ensureAccessKey(path), Date.now);
  if (port === 0) removeKeyOnExit(path);
  return pushIdentity;
}

// ポートが決まっていれば、DB を開く前に用意する。失敗した起動が、マイグレーションを当てないようにするため。
if (port !== 0) prepareAccessKeyOrExit(port);

const db = openOrExit(databasePath);
Reflect.set(globalThis, DATABASE_SLOT, db.$client);

// 内部エラーの件数の保存先と、例外を書いて数える口。場所は、口を渡すところで決める。
// DB を開く前に起きた失敗は、数えない。受け止めていない例外は、サーバーが終わる前に、その場で数える。
const internalErrorStore = createSqliteInternalErrorStore(db);
const internalErrorSurgeStore = createSqliteInternalErrorSurgeStore(db);
const errorLogOf = createErrorLog({
  store: internalErrorStore,
  clock: systemClock,
});
countUncaughtErrorsWith(globalThis, errorLogOf("uncaught").countErrorNow);
// 記録の始まりを残せなくても、起動は止めない。次の起動で、また残す。
try {
  internalErrorStore.beginRecording(systemClock.now());
} catch (error) {
  logError("Failed to note the start of the internal error record:", error);
}

// 実行が終わるまで、直近に終わった実行を読み直さない。状態の API が、5秒ごとに実行の表を調べないため。
// 実行が終わる書き込みは、実行の保存先とタスクの保存先のどちらからも起きるので、両方を包む。
const rawRunRepository = createSqliteRunRepository(db);
const finishedRuns = createRecentFinishedRuns({ runs: rawRunRepository });
const repository = finishedRuns.trackWorkItems(
  createSqliteWorkItemRepository(db),
);
const inputRequestRepository = createSqliteInputRequestRepository(db);
// プロダクトとリポジトリの管理の入口は、画面の API だけである。人の操作は、入口 `api` で、設定の履歴に書く。
const productRepository = createSqliteProductRepository(db, {
  clock: systemClock,
  entry: "api",
});

// 標準出力に1行残す。ユースケースと保存先の `log` に渡す。
function logLine(message: string): void {
  console.log(message);
}

// 作業の置き場は、ファクトリーだけが使う。ほかの利用者に、複製と実行の中身を読ませないため。
// ログインのフォルダは作らない。利用者が `claude auth login` で作る。
const dirs = resolveFactoryDirs(process.env, REPOSITORY_ROOT, homedir());
ensureFactoryDirs(dirs);
// 前のサーバーが、登録の前の確かめの途中で落ちると、使い捨ての場所が残る。起動のときに、古い残りだけを消す。
// 開発のサーバーは置き場を分け合うので、新しいものと、確かめのものでないものには触れない。
await clearScratchSpaces(dirs.scratch, systemClock.now());
usePrivateTemp(dirs.temp);
await removeStaleFolders(dirs.temp, {
  ...PRIVATE_TEMP_LEFTOVERS,
  now: systemClock.now(),
});

const runRepository = finishedRuns.trackRuns(rawRunRepository);
const runCleanupRepository = createSqliteRunCleanupRepository(db);
const settingsRepository = createSqliteFactorySettingsRepository(db, {
  clock: systemClock,
});
const changeRequestRepository = createSqliteChangeRequestRepository(db);
const commentIntakeStore = createSqliteCommentIntakeStore(db);
// Issue の扱いの保存先。足す回と、タスクの詳細(元の Issue のリンク)が使う。
const issueIntakeStore = createSqliteIssueIntakeStore(db, logLine);
// マージの後の見張りの保存先。見張る回と、人の出番と、タスクの詳細(マージの後の問題)と、確認済みにする操作が使う。
const postMergeWatchStore = createSqlitePostMergeWatchStore(db);
// 元の Issue を閉じる予定の保存先。閉じる回と、タスクの詳細(完了の理由の2文目)と、マージの後に残った Issue を閉じると選ぶ操作が使う。
const issueClosureStore = createSqliteIssueClosureStore(db);
// マージで完了したタスクの、元の Issue が残っていないかの記録。確かめる回と、一覧と、タスクの詳細と、閉じるか残すかを選ぶ操作が使う。
const issueLeftoverStore = createSqliteIssueLeftoverStore(db);
// PR の扱いの保存先。レビューのタスクを足す回と、タスクの詳細(元の PR のリンク)が使う。
const pullRequestIntakeStore = createSqlitePullRequestIntakeStore(db);
// レビューの実行ごとの記録の保存先。レビューの準備が、PR の先頭と方式を書く。
const pullRequestReviewStore = createSqlitePullRequestReviewStore(db);
const replyPostStore = createSqliteReplyPostStore(db);
// レビューの GitHub への投稿の記録の保存先。レビューを書く回と、タスクの詳細と、修正依頼の受け取りが使う。
const reviewPostStore = createSqliteReviewPostStore(db);
// ファクトリーの指摘への返信の記録の保存先。再レビューを始める回が使う。
const reviewReplyStore = createSqliteReviewReplyStore(db);
const reviewThreadResolveStore = createSqliteReviewThreadResolveStore(db);
// レビューの指摘を、元のタスクの修正に渡す判断の記録の保存先。渡す回と、タスクの詳細が使う。
const reviewHandoffStore = createSqliteReviewHandoffStore(db);
// 渡した指摘を直す修正の実行が push した後の、再レビューの判断と書き込みの保存先。再レビューを始める回と、タスクの詳細が使う。
const fixRereviewStore = createSqliteFixRereviewStore(db);
// 修正の後の再レビューを、決めずに待っている理由。再レビューを始める回が書き、実行の一覧が読む。サーバーを起こし直すと消える。
const fixRereviewWaits = createFixRereviewWaits();
// 先頭が、ファクトリーが最後に push したコミットと違う PR の印。見張りが付け外しし、詳細の画面が読む。
const commentIntakeHolds = createCommentIntakeHolds();
// 開いている PR が、取り込み先のブランチと衝突している確認待ちのタスクの印。PR の取り込みが付け外しする。
const pullRequestConflicts = createPullRequestConflicts();
// 確認待ちの PR の先頭のコミットと、その CI の進み具合。PR の取り込みが書き、ファクトリーの状態が読む。
const pullRequestCi = createPullRequestCi(() => systemClock.now().getTime());
// PR の状態と CI を読む問い合わせを控える時刻。PR の取り込みと、CI の失敗の見張りが、どちらも書いて読む。
const pullRequestBackoff = createQueryBackoff();
// 確認待ちの PR の、CI の失敗。PR の取り込みが記録し、見張り(`repairFailedCi`)が原因と流し直しを書く。
const ciRepairStore = createSqliteCiRepairStore(db);
const ciRepairsOf = createCiRepairsOf({
  ciRepairs: ciRepairStore,
  onError: errorLogOf("ci_repair").errorNameLogger(
    "Error in the record of a failed CI:",
  ),
});
const currentCiRepair = createCurrentCiRepair({
  ciRepairsOf,
  runs: runRepository,
  ci: pullRequestCi,
});
// GitHub への問い合わせを控える時刻。見張りが書き、詳細の画面が読む。
const commentIntakeBackoff = createQueryBackoff();
// 子のプロセスは、どれもこの1つに登録する。見張りを止めるときに、まとめて止めるため。
// 起動した子のプロセスグループは、データの置き場に記録する。強制終了で終わった後の起動が、残った子を止めるため。
const processLedger = createProcessLedger({ dir: dirs.children });
const registry = createProcessRegistry({ ledger: processLedger });
// gh で GitHub と話す ports。上限は `GH_LIMITS` で決め、どの ports がどの上限を受けるかは、`createGhAdapters` が決める。
const {
  repositories: githubRepositories,
  pullRequests,
  login: ghLogin,
  // CI の設定を読む。初期設定の PR の本文と、返信の投稿の関所(コメントで動くワークフロー)が、同じ読み出しを使う。
  ciExposure,
  // レビューする PR を読む。ラベルを付けた PR と、PR の状態と、着手の準備で読み直す PR の姿を読む。GitHub には何も書かない。
  reviewPullRequests: githubReviewPullRequests,
  // 投稿を頼まれたときに、PR を1つ読む。API か MCP の要求の中で動くので、gh の上限は、Bun.serve の idleTimeout より短い `timeoutMs` にする。
  reviewPullRequestsForRequest: githubReviewPullRequestsForRequest,
  // PR のコメントを読む。受け取りと、返信の投稿の関所(PR の状態)が、同じ読み出しを使う。
  comments: githubComments,
  reviewReplies: githubReviewReplies,
  // 受け取ったコメントに、目のリアクションをつける。受け取りと、再レビューの受け取りが使う。
  reactions: githubReactions,
  // GitHub にコメントを書き、レビューのスレッドを解決する。返信の投稿と、前の指摘のスレッドの解決が使う。
  replies: githubReplies,
  // ラベルを付けた Issue を読む。タスクにした Issue と断った Issue の記録も、ここで持つ。
  issues: githubIssues,
  mergeChecks: githubMergeChecks,
  // CI が落ちた、ファクトリーの PR のチェックを読み、PR に関わらない失敗のジョブを流し直す。
  ciJobs: githubCiJobs,
  reviews: githubReviews,
  repositoryCreator: githubRepositoryCreator,
  reader: githubReader,
} = createGhAdapters(GH_LIMITS, {
  env: process.env,
  reposDir: dirs.repos,
  registry,
  log: logLine,
  onFailure: errorLogOf("github").countFailure,
});
// caffeinate がなくても、起動は止めない(macOS 以外など)。スリープを防げないだけになる。
const sleepGuard = createCaffeinateSleepGuard({
  command: "caffeinate",
  pid: process.pid,
  env: process.env,
  registry,
});
const codexUsage = createRateLimitRecord(systemClock);
// claude と gh がなくても、起動は止めない。ログインがないとみなされ、着手しないだけになる。
// ログインの答えは、着手の確かめと画面の状態の読み出しで分け合う(実行が終わるたびに捨てる。`runSettled` を参照)。
const factoryStatus = createCachedLoginStatus(
  createCodexUsageStatus(
    createClaudeLogin({
      command: "claude",
      loginDir: dirs.login,
      env: process.env,
      clock: systemClock,
      registry,
    }),
    codexUsage,
    settingsRepository,
  ),
  systemClock,
);
const git = countReturnedFailures(
  createGitWorkspace({
    reposDir: dirs.repos,
    env: process.env,
    timeoutMs: GIT_TIMEOUT_MS,
    registry,
  }),
  GIT_FAILURE_JUDGES,
  errorLogOf("git_remote").countFailure,
);
// 一覧と中身の API が、同じ差分を覚えて使い回す。
const heldCiChanges = createHeldCiChanges(git, runRepository);
// betterleaks がなくても、起動は止めない。着手の前の確かめで、着手を見送るだけになる。
const leakScanner = createBetterleaksScanner({
  command: resolveBetterleaks(
    REPOSITORY_ROOT,
    process.env,
    LEAK_SCANNER_CHECK_TIMEOUT_MS,
  ),
  reposDir: dirs.repos,
  env: process.env,
  timeoutMs: LEAK_SCAN_TIMEOUT_MS,
  checkTimeoutMs: LEAK_SCANNER_CHECK_TIMEOUT_MS,
  registry,
});
const agentDirs = {
  env: process.env,
  loginDir: dirs.login,
  emptyGhConfig: dirs.emptyGhConfig,
  runsDir: dirs.runs,
};
// 着手の確かめと画面の状態の読み出しで、答えも、諦めるまでの時間も分け合う。
const codexLogin = createCachedCodexLogin(
  createCodexLogin({
    command: "codex",
    ...agentDirs,
    loginDir: dirs.codexLogin,
    timeoutMs: API_LOGIN_TIMEOUT_MS,
    registry,
    log: logLine,
  }),
  systemClock,
);
// 着手と、ファクトリーの状態の読み出しで、同じ印と、着手しなかった理由を見る。
const blocks = createStartBlocks();
// 並んでいる指摘だけの依頼の、ラベルの確かめの結果。指摘を渡す段が書き、着手の確かめと、タスクの詳細が読む。
const findingFixHolds = createFindingFixHolds({
  clock: systemClock,
  maxAgeMs: 2 * PULL_REQUEST_REVIEW_INTERVAL_MS,
});
// 実行の流れを止める合図は、流れ、一時停止、中止、着手で同じものを見る。
const control = createRunControl(runFlowsIn(globalThis, RUN_FLOWS_SLOT));
// エージェントが GitHub を読むための接続。実行の流れが動いている間だけ、その実行のリポジトリを読める。
// 接続の値は、推測できない値にする。同じ Mac のほかのプロセスが、値を当てて読めないようにするため。
const agentGithubSessions = createAgentGithubSessions({
  nextToken: () => crypto.randomUUID(),
  isActive: (runId) => control.isActive(runId),
  callLimit: AGENT_GITHUB_CALL_LIMIT,
});
// アシスタントのエージェントが、道具を引くための接続。質問に答えている間だけ使える。
const assistantSessions = createAssistantSessions({
  nextToken: () => crypto.randomUUID(),
  callLimit: ASSISTANT_LIMITS.toolCalls,
});
// エージェントがモデルを呼んだ記録の保存先。入口が足し、作業ログが起動ごとの内訳として読み、起動の終わりと穴埋めが集計する。
const agentApiCalls = createSqliteAgentApiCallRepository(db);
// エージェントが OpenTelemetry のログを送るための接続。起動の間だけ、その起動の記録を受けられる。
// 接続の値は、推測できない値にする。同じ Mac のほかのプロセスが、値を当てて送れないようにするため。
const agentTelemetrySessions = createAgentTelemetrySessions({
  nextToken: () => crypto.randomUUID(),
});
// 片付けの回、着手の確かめ、PR の取り込みで人のコミットを数える git は、錠を通して1つずつ流す。
// 片付けと、着手の fetch や新しい流れと、取り込みの fetch が、同じ複製で git のロックを取り合わないため。
// 着手した流れが動いている間は、片付けの側が予定を取り出さない(`createCleanUpRuns`)。
// 錠の順番を待つ間に見張りを止めた(開発中の評価し直しを含む)ときは、片付けと着手は、順番が来ても何もしない。閉じた接続で動かないため。
const gitTurn = createLock();
const startState = createStartState();
// 更新の準備のために、新しい作業の開始を止める印。メモリにだけ持ち、起こし直すと消える。
// 着手、判断、ファクトリーの状態、止める操作が、同じ印を見る。
const factoryHold = createFactoryHold({ clock: systemClock });
// サーバーが始めた仕事(見張りの1回、判断、状態を変える API の要求)の数。更新の前の確かめ(`inFlight`)が、子のプロセスの間の隙間も見るため。
const inFlightWork = createInFlightWork();
// 点検を流した様子。見張り、画面、人の出番、スリープの防止が読む。
const scheduledCheckRounds = createSqliteScheduledCheckRoundStore(db);
const keepAwake = createKeepAwake({
  guard: sleepGuard,
  runs: runRepository,
  control,
  scheduledChecks: scheduledCheckRounds,
  settings: settingsRepository,
  state: startState,
  workItems: repository,
  blocks,
  clock: systemClock,
});
// 見張りを止めた後は、すぐの確かめも始めない。止めた評価の実行が終わって、閉じた接続で着手しないため。
let stopped = false;
// 新しいリリースがあるかの見張り。自分のチェックアウトの CLI を子のプロセスで動かして確かめる。
// 子のプロセスは `registry` に登録するので、終わるときと時間切れで、孫まで止まる。環境は、サービスの定義が運ぶ変数と、gh のログインの変数だけにする。
// CLI は、渡した pid がサービスのものと違えば、git も gh も呼ばない。
const releaseWatch = createReleaseWatch({
  updater:
    releaseWatchConfig.kind === "off"
      ? undefined
      : createCliUpdater({
          cli: releaseWatchConfig.cli,
          cwd: REPOSITORY_ROOT,
          env: releaseWatchEnv(process.env),
          pid: process.pid,
          timeoutMs: RELEASE_CHECK_TIMEOUT_MS,
          registry,
          log: console.error,
          onFailure: errorLogOf("release_check").countFailure,
        }),
  clock: systemClock,
  serverCommit: serverVersion.commit,
  isStopped: () => stopped,
  log: logLine,
  onFailure: errorLogOf("release_check").countError,
});
// 画面から始める更新。予約を受けて、動いている作業が終わるのを待ち、更新を始める。
// 更新を始める口(`afktory update --background`)は、見張りと同じ CLI で、同じ条件のときだけ作る。
// 見張りを動かさないサーバー(`bun dev`、版を固定した見本とテスト)は、更新を始める口も持たず、予約を断る。
// 更新の記録と、前の更新が終わった時刻は、サービスの定義が決めるデータのフォルダの `update.json` と `last-update.json` で、CLI が書く。
// 動いているかの答えは、ファクトリーの状態(`Factory.inFlight`)と同じものを使う。待つ側と画面が、違う答えを見ないため。
const updateRun = createUpdateRun({
  updates: releaseWatch,
  records: createUpdateRecordFile(join(dirname(dirs.repos), "update.json")),
  starter:
    releaseWatchConfig.kind === "off"
      ? undefined
      : createCliUpdateStarter({
          cli: releaseWatchConfig.cli,
          cwd: REPOSITORY_ROOT,
          env: releaseWatchEnv(process.env),
          pid: process.pid,
          timeoutMs: UPDATE_START_TIMEOUT_MS,
          registry,
          log: console.error,
        }),
  hold: factoryHold,
  autoUpdate: () => settingsRepository.get().autoUpdate,
  autoUpdateIntervalHours: () =>
    settingsRepository.get().autoUpdateIntervalHours,
  lastUpdate: createLastUpdateFile(
    join(dirname(dirs.repos), "last-update.json"),
  ),
  starts: createSqliteUpdateStarts(db),
  onError: errorLogOf("update").errorLogger(
    "Error in the memory of the update:",
  ),
  countError: errorLogOf("update").countError,
  log: logLine,
  busy: createFactoryActivity({
    runs: runRepository,
    workItems: repository,
    control,
    processes: registry,
    work: inFlightWork,
  }).inFlight,
  clock: systemClock,
  server: {
    commit: serverVersion.commit,
    startedAtMs: systemClock.now().getTime(),
  },
  onMayStart: startSoon,
  isStopped: () => stopped,
});
// 見張り(`watchStart`)は、着手のユースケースより後に作るので、ここでは遅れて呼ぶ。
// 前の回が流れている間に呼ばれたら、その回の直後に1回だけ流し直す。同時には走らず、頼みも読み落とさない。
// 流している回は、頼みより前の状態を読んでいるかもしれないため。
function startSoon() {
  if (!stopped) watchStart.request();
}
// 判断を待つタスクのパターンを、次の間隔を待たずに選ぶ。前の回が流れている間に呼ばれたら、その回の直後に1回だけ流し直す。
// パターンを選ばずにタスクを足したときと、やり直して着手待ちに戻したときに呼ぶ。
function routePatternsSoon() {
  if (!stopped) routePatternsWatcher.request();
}
// Issue か、点検か、監査が見つけた不具合か、監査の提案からタスクを足したら、パターンの判断を流し、着手も確かめる。判断を待つタスクは、判断が済むまで着手しない。
function issueItemsAdded() {
  routePatternsSoon();
  startSoon();
}
// Issue からの追加を、次の間隔を待たずに流す。設定を入れたとき、ラベルが変わったとき、リポジトリを登録したとき、
// 元の Issue も閉じる選びで、タスクを変更不要で完了にしたとき、マージの後に残った元の Issue を閉じると選んだときに呼ぶ(閉じる段が、同じ回の中にあるため)。
// 前の回が流れている間に呼ばれたら、その回の直後に1回だけ流し直す。同時には走らず、頼みも読み落とさない。
// 流している回は、頼みより前の状態を読んでいるかもしれないため。
function issueIntakeSoon() {
  if (!stopped) issueIntakeWatcher.request();
}
// ラベルを付けた PR を、レビューのタスクとして、次の間隔を待たずに流す。`issueIntakeSoon` と同じ考え方で、設定を入れたとき、ラベルが変わったとき、リポジトリを登録したときに呼ぶ。
function pullRequestReviewSoon() {
  if (!stopped) pullRequestReviewWatcher.request();
}
// 人が「今すぐ点検」を押した点検と、既定のブランチの CI が落ちて早める点検を、次の間隔を待たずに流す。前の回が流れている間に呼ばれたら、その回の直後に1回だけ流し直す。
function scheduledChecksSoon() {
  if (!stopped) scheduledChecksWatcher.request();
}
// 監査を足すかを、次の回を待たずに調べる。前の回が流れている間は、見張りが飛ばす。
function mergedAuditSoon() {
  if (!stopped) watchMergedAudit();
}
// 片付けを、次の回を待たずに流す。前の回は、短くする前の日数を読んでいるかもしれないので、流れていれば、その直後に1回だけ流し直す。
function cleanUpSoon() {
  if (!stopped) cleanUpWatcher.request();
}
// Issue と PR のラベルが変わったら、どちらも読み直す。ラベルは、同じ接頭辞で決まるため。
function labelsChanged() {
  issueIntakeSoon();
  pullRequestReviewSoon();
}
// リポジトリを登録したら、着手を確かめ、Issue と PR も読む。新しいリポジトリに、ラベルを作るため。
function repositoryRegistered() {
  startSoon();
  labelsChanged();
}
// 実行が終わるたびに、片付けの回も流す。止めた流れが使っていた worktree の片付けは、その流れが終わるまで飛ばされるので、
// 着手が続いて1日ごとの回がいつも流れと重なっても、予定を残し続けないため。
function runSettled() {
  // 終わった実行は、ログインが切れて終わったかもしれない。次の確かめで、ログインを聞き直す。
  factoryStatus.forgetLogin();
  dockerCheck.forget();
  if (stopped) return;
  cleanUpWatcher.request();
  sandboxesWatcher.request();
  watchStart.request();
  watchReplies();
  briefInputWatcher.request();
  // 終わったレビューの結果を、次の間隔を待たずに書く。
  pullRequestReviewSoon();
}
const RUNNER_ERROR = "Error in the work item runner:";
const logRunnerError = errorLogOf("work_start").errorLogger(RUNNER_ERROR);
// スリープの防止を、今の状態に合わせる。見張りを止めた後は、止めた防止を起こし直さないよう、何もしない。
// 投げても、呼んだ回の結果を隠さないよう、ここで記録して止める。
function reconcileKeepAwake() {
  if (stopped) return;
  try {
    keepAwake();
  } catch (error) {
    logRunnerError(error);
  }
}
// 使うリポジトリを GitHub で確かめる。着手と再開の前の確かめと、登録と元に戻すときの確かめが、同じものを使う。
const checkRepository = createCheckRepository({
  products: productRepository,
  github: githubRepositories,
  clock: systemClock,
});
// push の直前の、向き先の確かめ。再開の前と同じリポジトリの決め方を使う。
const checkPushTarget = createCheckPushTarget({
  workItems: repository,
  products: productRepository,
  github: githubRepositories,
});
// VM の中へ入る口。VM を使わないサーバーでは undefined で、VM の中では何も動かせない。
const sbxCommand = resolveSbxCommand(process.env);
const sandboxEntry =
  sbxCommand === undefined
    ? undefined
    : { command: sbxCommand, env: process.env, log: logLine };
// 設定が囲いを求めるリポジトリの、コマンドを閉じ込める囲い。
// 開発のサーバーでは、ログインと鍵の置き場が、複製と実行の置き場と別である。
// ふだんのサーバーの囲いからも、開発のサーバーが点検に貸したログインを読ませない。
const dataFolders = [
  dirname(dirs.runs),
  dirname(dirs.login),
  resolveDevelopmentDataHome(process.env, homedir()),
] as const;
const systemTempFolders = readSystemTempFolders();
const confinement = createConfinement({
  command: "/usr/bin/sandbox-exec",
  home: homedir(),
  dataFolders: [...dataFolders],
  databasePath,
  readableFolders: [dirs.emptyGhConfig],
  cacheDir: dirs.cache,
  systemTempFolders,
  deniedPorts: () => [server.port ?? PRODUCTION_PORT, PRODUCTION_PORT],
});
const runFolders = createRunFolders({ runsDir: dirs.runs });
const openConfinement = createOpenConfinement({
  confinement,
  git,
  folders: runFolders,
  dirs,
});
// タスクの検証が、エージェントと同じ環境でコマンドを流す。同じ置き場の mise の信頼を使うため。
const shellCommands = createShellCommandRunner({
  env: agentEnv({
    ...agentDirs,
    disableGitHooks: false,
    readsMiseConfig: true,
  }),
  registry,
  confinement,
  sandbox: sandboxEntry && {
    ...sandboxEntry,
    commandEnv: sandboxedAgentEnv({
      ...agentDirs,
      disableGitHooks: false,
      readsMiseConfig: true,
    }),
  },
});
const codexRunner = createCodexRunner({
  command: "codex",
  ...agentDirs,
  loginDir: dirs.codexLogin,
  privateFolders: [homedir(), ...dataFolders, ...systemTempFolders],
  confinement,
  port: () => server.port ?? PRODUCTION_PORT,
  registry,
  clock: systemClock,
  usage: codexUsage,
  log: logLine,
});
// 実行と、登録の前の確かめが、同じエージェントの起動を使う。登録しておくので、見張りを止めるときに、確かめの子もまとめて止まる。
const agentRunner = createRunnerByModel({
  claude: createClaudeRunner({
    command: "claude",
    ...agentDirs,
    registry,
    confinement,
    sandbox: sandboxEntry,
    clock: systemClock,
    log: logLine,
  }),
  codex: codexRunner,
});
// 起動の前に、同じ claude の版を読む。
const agentVersion = createClaudeVersion({
  command: "claude",
  ...agentDirs,
  registry,
});
// VM を開く側と見回る側が、同じ控えと同じ錠を使う。開いている途中の VM を、見回りが片付けないためである。
const sandboxRecords = createSqliteRunSandboxRecords(db, systemClock);
const sandboxes = sandboxEntry && {
  sandbox: createSbxSandbox({ ...sandboxEntry, registry }),
  records: sandboxRecords,
  turn: createKeyedLock(),
};
// VM の様子を、画面に出すために読む。VM を使わないサーバーでは undefined。
const sandboxReads = sandboxEntry &&
  sandboxes && {
    ...sandboxes,
    sandbox: createSbxSandbox({
      ...sandboxEntry,
      registry,
      timeoutMs: SANDBOX_LIST_TIMEOUT_MS,
    }),
    turn: limitWait(sandboxes.turn, SANDBOX_TURN_LIMIT_MS),
    usage: createSbxUsageReader({ ...sandboxEntry, registry }),
  };
// 実行を閉じ込める VM を開く。VM を使わないサーバーでは undefined で、Docker を使うリポジトリの実行は失敗する。
const openSandbox =
  sandboxEntry &&
  sandboxes &&
  createOpenSandbox({
    ...sandboxes,
    templates: createSbxTemplates({
      ...sandboxEntry,
      registry,
      claudeVersion: () => agentVersion.read(privateTemp()),
      bun: { path: process.execPath, version: Bun.version },
      // データの置き場ごとに分ける。同じ Mac の開発用のサーバーと、互いのひな形を消し合わないためである。
      repository: `${APP_NAME}-${Bun.hash(dirs.runs).toString(16)}`,
    }),
    commands: shellCommands,
    git,
    folders: runFolders,
    dirs,
    clock: systemClock,
    sharedBy: () => settingsRepository.get().parallelDockerRuns,
    sizeOf: (sharedBy) =>
      sandboxSizeOf(
        {
          cpus: availableParallelism(),
          memoryMib: Math.floor(totalmem() / 1024 ** 2),
        },
        sharedBy,
      ),
    hostPort: () => server.port ?? PRODUCTION_PORT,
  });
// 拡張のファイルを書く。実行と、登録の前の確かめが使う。
const extensionStore = createExtensionStore();
// 操作の録画の記録と、録画のファイル。録る段が書き、画面の API が読む。
const runRecordingRepository = createSqliteRunRecordingRepository(db);
const recordingFiles = createRecordingFiles();
// 画面の撮影の記録と、画像のファイル。撮る段が書き、画面の API が読む。
const runScreenshotsRepository = createSqliteRunScreenshotsRepository(db);
const screenshotFiles = createScreenshotFiles();
const prePrReviewRepository = createSqlitePrePrReviewRepository(db);
// 実行のエージェントの出力を読む。実行が本文の確認に、画面が作業ログに使う。
const workLogReader = createWorkLogReader({ dirs });
const runDesignRepository = createSqliteRunDesignRepository(db);
const designOverviewRepository = createSqliteDesignOverviewRepository(db);
const designRefutationRepository = createSqliteDesignRefutationRepository(db);
const designMockupRepository = createSqliteDesignMockupRepository(db);
const mockupRevisionRepository = createSqliteMockupRevisionRepository(db);
const workItemImageRepository = createSqliteWorkItemImageRepository(db);
const itemOverviewRepository = createSqliteItemOverviewRepository(db);
const workItemSplitRepository = createSqliteWorkItemSplitRepository(db);
const designRedoRepository = createSqliteDesignRedoRepository(db);
const runRequirementsRepository = createSqliteRunRequirementsRepository(db);
const requirementsRedoRepository = createSqliteRequirementsRedoRepository(db);
// 監査の指摘が挙げた、提案の台帳。監査の報告を書かせる頼みと、その報告の読み取りと、一覧の API が読む。
const auditProposalStore = createSqliteAuditProposalStore(db);
const mergedAuditStore = createSqliteMergedAuditStore(db);
// OS のユーザー名。返信の本文に、パスの部分として出してはいけない名前である。分からなければ空文字にして、確かめを掛けない。
function osUserName(): string {
  try {
    return userInfo().username;
  } catch {
    return process.env["USER"] ?? "";
  }
}
// GitHub に書く文で、書き換える、この Mac のフォルダと、本名と、コンピューターの名前と、残ってはいけない名前。長いパスから先に当てる(`localFolderMatches`)。
// データのフォルダの下にあるものは、データのフォルダの名前になる。ホームは、一番短いので、最後に当たる。
// ログインのフォルダ(`dirs.login`)は、いつも、リポジトリの外のデータの置き場(`afktory`)の下にある。
// データのフォルダは、開発では `afktory-dev` で、`AFKTORY_DATA_DIR` があれば、その場所になる。ログインのフォルダは、そのどちらの下にもない。そのため、別に挙げる。
const local = localNamesOf(
  {
    data: dirname(dirs.repos),
    login: dirs.login,
    source: REPOSITORY_ROOT,
    home: homedir(),
  },
  osUserName(),
  readMachineNames(),
);
// エージェントの起動の記録(claude の版を含む)。実行が足し、実行の一覧が読む。
const runLaunchRepository = createSqliteRunLaunchRepository(db);
// ファクトリーが作った PR のタスクと、その PR のレビューのタスクを、互いに引く。詳細が、互いへのリンクを出すのと、PR の終わりをレビューのタスクに伝えるのと、レビューに元の依頼を渡すのに使う。
const reviewLinks = createResolveReviewOrigin({
  repository,
  runs: runRepository,
  pullRequests: pullRequestIntakeStore,
  issues: issueIntakeStore,
  products: productRepository,
});
// 衝突の自動の解消を、PR のレビューの指摘の扱いが決まるまで待たせる。並べるときと、始めるときの確かめと、修正の実行に載せるときと、詳細の「始まるか」が、同じものを使う。
const reviewResolutionHold = createReviewResolutionHold({
  settings: settingsRepository,
  workItems: repository,
  origins: reviewLinks,
  runs: runRepository,
  handoffs: reviewHandoffStore,
  pullRequests: pullRequestIntakeStore,
  clock: systemClock,
  onError: errorLogOf("conflict_resolution").errorNameLogger(
    "Error in the review wait of the conflict resolution:",
  ),
});
// 並んでいる依頼を、PR のレビューのために待たせるか。着手の確かめと、待ちの理由と、詳細の「始まるか」が、同じものを使う。
const queuedReviewHold = createQueuedReviewHold({
  reviewHold: reviewResolutionHold,
  // 待ちの読み出しの後に作るので、呼ぶときに引く。
  ciReviewHold: (item, origin, headSha) => ciReviewHold(item, origin, headSha),
  workItems: repository,
  runs: runRepository,
});
const runWorkItem = createRunWorkItem({
  runs: runRepository,
  runSessions: createSqliteRunSessionRepository(db),
  runLaunches: runLaunchRepository,
  apiCalls: agentApiCalls,
  prePrReviews: prePrReviewRepository,
  reviewReaders: createSqliteReviewReaderRepository(db),
  // PR の本文に書いたコマンドを、記録と照らした結果。
  claimChecks: createSqlitePrClaimCheckRepository(db),
  workLog: workLogReader,
  launchRecords: runLaunchRepository,
  mergedAudits: mergedAuditStore,
  runRequirements: runRequirementsRepository,
  requirementsRedos: requirementsRedoRepository,
  runDesigns: runDesignRepository,
  designRefutations: designRefutationRepository,
  designMockups: designMockupRepository,
  designOverviews: designOverviewRepository,
  mockupRevisions: mockupRevisionRepository,
  images: workItemImageRepository,
  imageFiles: createRunImageFiles(),
  replaceFile,
  designRedos: designRedoRepository,
  workItems: repository,
  inputRequests: inputRequestRepository,
  settings: settingsRepository,
  git,
  ciJobs: githubCiJobs,
  jobLogs: githubReviewPullRequests,
  githubBackoff: pullRequestBackoff,
  findingHolds: findingFixHolds,
  commands: shellCommands,
  mutationReport: createMutationReportFile(),
  runOutputs: createRunOutputs(errorLogOf("run").logError),
  mutationTests: createSqliteMutationTestRepository(db),
  recordingFiles,
  recordingVideos: recordingFiles,
  runRecordings: runRecordingRepository,
  screenshotFiles,
  runScreenshots: runScreenshotsRepository,
  agent: agentRunner,
  agentVersion,
  pullRequests,
  changeRequests: changeRequestRepository,
  leaks: leakScanner,
  // push の前に、エージェントが足した依存を、npm のレジストリで確かめる。レビューの準備は、版を変えた依存の事実を読む。
  packageRegistry: countReturnedFailures(
    createNpmRegistry({
      timeoutMs: NPM_REGISTRY_TIMEOUT_MS,
      ...(registryUrl === undefined ? {} : { baseUrl: registryUrl }),
    }),
    NPM_FAILURE_JUDGES,
    errorLogOf("npm").countFailure,
  ),
  packageRanges: SEMVER_RANGES,
  // `bunfig.toml` と `.yarnrc.yml` を読む。
  parseToml: (text) => Bun.TOML.parse(text),
  parseYaml: (text) => Bun.YAML.parse(text),
  dependencyDeadline: () => AbortSignal.timeout(DEPENDENCY_CHECK_DEADLINE_MS),
  checkPushTarget,
  // Issue から足したタスクの PR の本文に、Issue を閉じる行を足すために、元の Issue を読む。
  issues: issueIntakeStore,
  // 設計で分けたサブタスクの PR の本文に、親の Issue を参照する行を足すために、サブタスクの親を読む。
  splits: workItemSplitRepository,
  products: productRepository,
  // 初期設定の PR の本文に、CI の設定を書くために読む。
  ciExposure,
  extensions: extensionStore,
  status: factoryStatus,
  clock: systemClock,
  cleanups: runCleanupRepository,
  control,
  pullRequestConflicts,
  // 衝突している PR への修正依頼の実行に、自動の解消を並べてよい条件に当てはまれば、衝突の解消も載せる。
  joinableStatus: createJoinableStatus({
    runs: runRepository,
    changeRequests: changeRequestRepository,
    settings: settingsRepository,
    pullRequests,
    pullRequestConflicts,
    reviewHold: reviewResolutionHold,
  }),
  ids: uuidV7IdGenerator,
  // エージェントが、モデルを呼んだ記録を送る先。起動ごとに開き、終わったら閉じる。
  // 入口のポートは、待ち受けを始めた後に決まるので、開くときに読む。
  agentTelemetry: {
    open: (launch) => {
      // 送り先を先に組み立てる。ポートを読んで投げても、開いた接続が残らないようにするため。
      const endpoint = `http://127.0.0.1:${server.port ?? PRODUCTION_PORT}${AGENT_TELEMETRY_PATH}`;
      return { endpoint, token: agentTelemetrySessions.open(launch) };
    },
    close: (target) => {
      agentTelemetrySessions.close(target.token);
    },
  },
  dirs,
  local,
  // リポジトリの `.mcp.json` が、このサーバー自身の MCP の入口を指していたら、エージェントに渡さない。
  // ポートは、待ち受けを始めた後に決まる(`PORT=0` のときは、OS が割り当てる)ので、読むときに答える。
  // 開発用のサーバーでも、本番の固定のポートの入口は渡さない。同じ利用者の、動いている本番のサーバーを、エージェントに操作させないため。
  logError: errorLogOf("run").logError,
  log: logLine,
  auditProposals: auditProposalStore,
  makeDefectItems: createMakeDefectItems({
    audits: mergedAuditStore,
    repository,
    products: productRepository,
    clock: systemClock,
    idGenerator: uuidV7IdGenerator,
  }),
  addProposalItems: createAddProposalItems({
    proposals: auditProposalStore,
    links: createSqliteAuditProposalLinkStore(db),
    settings: settingsRepository,
    products: productRepository,
    clock: systemClock,
    idGenerator: uuidV7IdGenerator,
    onItemsAdded: issueItemsAdded,
    log: logLine,
  }),
  onItemsAdded: issueItemsAdded,
  readProductStage: (git, fullName, sha) =>
    readProductStage(git, fullName, sha, [
      server.port ?? PRODUCTION_PORT,
      PRODUCTION_PORT,
    ]),
  readRepositoryStage: (git, fullName, sha) =>
    readRepositoryStage(git, fullName, sha, [
      server.port ?? PRODUCTION_PORT,
      PRODUCTION_PORT,
    ]),
  factoryStage: FACTORY_STAGE,
  factorySetupStage: FACTORY_SETUP_STAGE,
  openSandbox,
  openConfinement,
  // 入口のポートは、待ち受けを始めた後に決まるので、渡すときに読む。
  factoryMcpServers: (run, place) =>
    factoryMcpServers(
      urlFrom(place, `http://127.0.0.1:${server.port ?? PRODUCTION_PORT}`),
      agentGithubSessions.open(
        run.id,
        run.repository,
        run.scope,
        run.reviewedPullRequest,
      ),
    ),
  factoryPrTemplate: FACTORY_PR_TEMPLATE,
  parseRepoConfig,
  prText: PR_TEXT_FORMAT,
  claimJudge: CLAIM_JUDGE_FORMAT,
  entryReplies: ENTRY_REPLIES_FORMAT,
  findingAnswers: FINDING_ANSWERS_FORMAT,
  unseenScreens: UNSEEN_SCREENS_FORMAT,
  setupPrText: SETUP_PR_TEXT_FORMAT,
  requirementsFormat: REQUIREMENTS_FORMAT,
  designFormat: DESIGN_FORMAT,
  designRefutationFormat: DESIGN_REFUTATION_FORMAT,
  designMockupFormat: DESIGN_MOCKUP_FORMAT,
  designOverviewFormat: DESIGN_OVERVIEW_FORMAT,
  investigationReport: INVESTIGATION_REPORT_FORMAT,
  reviewReport: REVIEW_REPORT_FORMAT,
  reviewCoordination: REVIEW_COORDINATION_FORMAT,
  reviewTriage: REVIEW_TRIAGE_FORMAT,
  // レビューのタスクの、元の PR と、準備で読み直す PR の姿と、実行ごとの記録。
  pullRequestIntake: pullRequestIntakeStore,
  reviewPullRequests: githubReviewPullRequests,
  readOriginRequest: createReadOriginRequest({
    origins: reviewLinks,
    runs: runRepository,
    runRequirements: runRequirementsRepository,
    runDesigns: runDesignRepository,
    runScreenshots: runScreenshotsRepository,
    splits: workItemSplitRepository,
    changeRequests: changeRequestRepository,
  }),
  reviews: pullRequestReviewStore,
  wait: (milliseconds) => Bun.sleep(milliseconds),
});
// 設定のファイルの確かめの記憶。着手の確かめと画面の読み出しが、同じ取り込みの間隔と結果を使う。
const repositoryConfigs = createRepositoryConfigs({
  git,
  parseRepoConfig,
  clock: systemClock,
  onError: logRunnerError,
});
// 実行が VM を使うか。着手の確かめと、PR の待ちの答えが、同じものを使う。
const usesDocker = createDockerUse({
  configs: repositoryConfigs,
  records: sandboxRecords,
});
// VM を使う準備ができているか。着手の確かめが確かめ直し、PR の待ちの答えが、最後の答えを読む。
const dockerReadiness = createSbxReadiness(
  sandboxEntry && { ...sandboxEntry, registry },
);
const dockerCheck = createDockerCheck({
  readiness: dockerReadiness,
  clock: systemClock,
});
// 拡張リポジトリの確かめの記憶。着手の確かめと画面の読み出しが、同じ取り込みの間隔と結果を使う。
// 拡張を読むときは、作業するリポジトリの拡張と同じに、このサーバー自身の MCP の入口を指すサーバーを捨てる。
const productExtensionChecks = createProductExtensionChecks({
  git,
  github: githubRepositories,
  renameExtension: (githubId, fullName) => {
    // 名前に追従するのは、着手の前の確かめで、ファクトリー自身である。
    productRepository.renameExtension(githubId, fullName, "factory");
  },
  readStage: (fullName, sha) =>
    readProductStage(git, fullName, sha, [
      server.port ?? PRODUCTION_PORT,
      PRODUCTION_PORT,
    ]),
  factorySetupStage: FACTORY_SETUP_STAGE,
  clock: systemClock,
  onError: logRunnerError,
  countError: errorLogOf("work_start").countError,
});
// 着手の前の、パターンの判断。誰もパターンを選んでいないタスクを、タスクの文から選んだパターンで着手させる。
// 見張り(`routePatternsWatcher`)が流す。git には触れないので、着手の確かめの錠(`gitTurn`)は取らない。
// 登録の前の確かめとは、別の印で流す。互いを断らない。
const routeWorkItemPatterns = createRouteWorkItemPatterns({
  status: factoryStatus,
  codexLogin,
  runs: runRepository,
  workItems: repository,
  products: productRepository,
  settings: settingsRepository,
  clock: systemClock,
  hold: factoryHold,
  inFlight: inFlightWork,
  agent: agentRunner,
  extensions: extensionStore,
  scratch: createScratchSpaces({
    dir: dirs.scratch,
    ids: uuidV7IdGenerator,
  }),
  factoryStage: FACTORY_STAGE,
  format: PATTERN_ROUTING_FORMAT,
  ids: uuidV7IdGenerator,
  images: workItemImageRepository,
  log: logLine,
  logError: errorLogOf("pattern_routing").logError,
  // 判断を終えたタスクが、次の間隔を待たずに着手できるようにする。
  onSettled: startSoon,
});
// 入力待ちの止まりの要点を作る。見張り(`briefInputWatcher`)が流す。
const briefInputRequests = createBriefInputRequests({
  status: factoryStatus,
  codexLogin,
  runs: runRepository,
  workItems: repository,
  inputRequests: inputRequestRepository,
  settings: settingsRepository,
  clock: systemClock,
  hold: factoryHold,
  inFlight: inFlightWork,
  agent: agentRunner,
  extensions: extensionStore,
  scratch: createScratchSpaces({
    dir: dirs.scratch,
    ids: uuidV7IdGenerator,
  }),
  factoryStage: FACTORY_STAGE,
  inputBriefFormat: INPUT_BRIEF_FORMAT,
  ids: uuidV7IdGenerator,
  log: logLine,
  logError: errorLogOf("input_brief").logError,
});
// タスクの長い説明の要点を作る。見張り(`watchItemOverviews`)が流す。
const drawItemOverviews = createDrawItemOverviews({
  status: factoryStatus,
  codexLogin,
  runs: runRepository,
  workItems: repository,
  itemOverviews: itemOverviewRepository,
  settings: settingsRepository,
  clock: systemClock,
  hold: factoryHold,
  inFlight: inFlightWork,
  agent: agentRunner,
  extensions: extensionStore,
  scratch: createScratchSpaces({
    dir: dirs.scratch,
    ids: uuidV7IdGenerator,
  }),
  factoryStage: FACTORY_STAGE,
  itemOverviewFormat: ITEM_OVERVIEW_FORMAT,
  ids: uuidV7IdGenerator,
  log: logLine,
  logError: errorLogOf("item_overview").logError,
});
// 人の確認を待つ設計のうち、読める要点がないものを、まとめ直す。見張り(`watchDesignOverviews`)が流す。
const drawDesignOverviews = createDrawDesignOverviews({
  status: factoryStatus,
  codexLogin,
  runs: runRepository,
  workItems: repository,
  runDesigns: runDesignRepository,
  runRequirements: runRequirementsRepository,
  designOverviews: designOverviewRepository,
  settings: settingsRepository,
  clock: systemClock,
  hold: factoryHold,
  inFlight: inFlightWork,
  agent: agentRunner,
  extensions: extensionStore,
  scratch: createScratchSpaces({
    dir: dirs.scratch,
    ids: uuidV7IdGenerator,
  }),
  factoryStage: FACTORY_STAGE,
  designOverviewFormat: DESIGN_OVERVIEW_FORMAT,
  ids: uuidV7IdGenerator,
  log: logLine,
  logError: errorLogOf("design_overview").logError,
});
const startNextWorkItem = createStartNextWorkItem({
  codexLogin,
  splits: workItemSplitRepository,
  update: updateRun,
  patternJudging: routeWorkItemPatterns,
  settings: settingsRepository,
  findingHolds: findingFixHolds,
  reviewHold: createQueuedStartHold({
    reviewHold: queuedReviewHold,
    backoff: pullRequestBackoff,
    clock: systemClock,
  }),
  runs: runRepository,
  workItems: repository,
  inputRequests: inputRequestRepository,
  products: productRepository,
  pullRequests: pullRequestIntakeStore,
  usesDocker,
  docker: dockerCheck,
  sandboxes: sandboxRecords,
  status: factoryStatus,
  git,
  ghLogin,
  leakScanner,
  checkRepository,
  github: githubRepositories,
  configs: repositoryConfigs,
  checkConfigs: createCheckRegisteredConfigs({
    products: productRepository,
    configs: repositoryConfigs,
  }),
  extensionChecks: productExtensionChecks,
  checkExtensions: createCheckRegisteredExtensions({
    products: productRepository,
    checks: productExtensionChecks,
    blocks,
  }),
  changeRequests: changeRequestRepository,
  blocks,
  // レビューのタスクは、PR の先頭のコミットの CI が終わるまで着手しない。
  reviewCiWait: createReviewCiWait({
    clock: systemClock,
    read: createReadHeadChecks({
      pullRequestIntake: pullRequestIntakeStore,
      reviewPullRequests: githubReviewPullRequests,
    }),
  }),
  hold: factoryHold,
  state: startState,
  clock: systemClock,
  ids: uuidV7IdGenerator,
  runWorkItem,
  control,
  onRunSettled: runSettled,
  onError: logRunnerError,
});
// ファクトリーが作った PR が終わったとき、その PR のレビューのタスクを、見張りの回を待たずに終わらせる。同期の取り込みと、閉じる操作が呼ぶ。
const finishReviewItemsOfPullRequest = createFinishReviewItemsOfPullRequest({
  workItems: repository,
  pullRequests: pullRequestIntakeStore,
  reviews: reviewLinks,
  clock: systemClock,
  log: logLine,
  onError: errorLogOf("pull_request_review").errorLogger(RUNNER_ERROR),
});
const syncPullRequests = createSyncPullRequests({
  runs: runRepository,
  finishReviews: finishReviewItemsOfPullRequest,
  // 修正の実行が動いている間に PR が終わったら、その流れを止める。
  control,
  workItems: repository,
  pullRequests,
  conflicts: pullRequestConflicts,
  ci: pullRequestCi,
  recordCi: createRecordCiResult({
    ciRepairs: ciRepairStore,
    workItems: repository,
    ci: pullRequestCi,
    clock: systemClock,
    idGenerator: uuidV7IdGenerator,
    onError: errorLogOf("ci_repair").errorNameLogger(
      "Error in recording the CI of a pull request:",
    ),
  }),
  backoff: pullRequestBackoff,
  // 衝突の印を付けた確認待ちのタスクに、自動進行が入っていれば、衝突の解消の依頼を並べる。
  autoResolution: createQueueAutoConflictResolution({
    workItems: repository,
    runs: runRepository,
    changeRequests: changeRequestRepository,
    settings: settingsRepository,
    conflicts: pullRequestConflicts,
    reviewHold: reviewResolutionHold,
    clock: systemClock,
    idGenerator: uuidV7IdGenerator,
    onMayStart: startSoon,
  }),
  git,
  gitTurn,
  cleanups: runCleanupRepository,
  // 初期設定の PR がマージされたら、着手の確かめと同じ印と記憶を消し、次の間隔を待たずに着手を確かめる。
  configs: repositoryConfigs,
  blocks,
  onMayStart: startSoon,
  clock: systemClock,
  dirs,
  log: logLine,
  onError: errorLogOf("pull_request_sync").errorLogger(RUNNER_ERROR),
});
// GitHub のコメントを、修正依頼として受け取る。実行は、依頼を並べた後の着手の確かめが始める。
const receiveGithubComments = createReceiveGithubComments({
  runs: runRepository,
  workItems: repository,
  changeRequests: changeRequestRepository,
  store: commentIntakeStore,
  reviewPosts: reviewPostStore,
  comments: githubComments,
  reactions: githubReactions,
  holds: commentIntakeHolds,
  settings: settingsRepository,
  backoff: commentIntakeBackoff,
  clock: systemClock,
  idGenerator: uuidV7IdGenerator,
  onMayStart: startSoon,
  pause: (ms) => Bun.sleep(ms),
  log: logLine,
});
// Issue と PR の読み込みの様子。見張りの回が書き、ファクトリーの状態と「今すぐ読む」の答えが読む。
const githubIntakeStatus = createGithubIntakeStatus({
  settings: settingsRepository,
  clock: systemClock,
  // 見張りの口(`WATCH_UNLESS_HELD`)と同じ。止めている間の頼みは、見張りが覚えるだけで、回を始めないため。
  held: () => factoryHold.active(),
});
// ラベルを付けた Issue を、タスクとして足す。足した後の着手は、着手の確かめが始める。
// Issue の本文の画像は、タスクと一緒に保存するために、足す前に取る。
const addGithubIssues = createAddGithubIssues({
  settings: settingsRepository,
  products: productRepository,
  workItems: repository,
  github: githubIssues,
  markdownOfRendered: markdownOfRenderedHtml,
  startImageRound: createReadIssueImages({
    addressesOfRendered: imageAddressesOfRenderedHtml,
    fetcher: createGithubImageFetcher({
      timeoutMs: ISSUE_IMAGE_TIME_LIMITS.imageMs,
    }),
    clock: systemClock,
    held: () => factoryHold.active(),
  }),
  store: issueIntakeStore,
  clock: systemClock,
  idGenerator: uuidV7IdGenerator,
  onMayStart: issueItemsAdded,
  log: logLine,
  onError: errorLogOf("issue_intake").errorLogger("Error in the Issue intake:"),
});
// Issue が閉じられた、着手していないタスクを、中止にする。Issue を足す回の後に流す。
const cancelClosedIssueItems = createCancelClosedIssueItems({
  settings: settingsRepository,
  store: issueIntakeStore,
  github: githubIssues,
  workItems: repository,
  clock: systemClock,
  log: logLine,
  onError: errorLogOf("issue_intake").errorLogger("Error in the Issue cancel:"),
});
// 足した後の、元の Issue の本文の編集とコメントの追加を確かめる。タスクには取り込まず、時刻と数だけを記録する。
const checkIssueChanges = createCheckIssueChanges({
  settings: settingsRepository,
  store: issueIntakeStore,
  github: githubIssues,
  log: logLine,
  onError: errorLogOf("issue_intake").errorLogger(
    "Error in the Issue change check:",
  ),
});
// ラベルを付けた PR を、レビューのタスクとして足す。足した後の着手は、着手の確かめが始める。
const addGithubPullRequests = createAddGithubPullRequests({
  settings: settingsRepository,
  products: productRepository,
  workItems: repository,
  github: githubReviewPullRequests,
  labels: githubIssues,
  store: pullRequestIntakeStore,
  clock: systemClock,
  idGenerator: uuidV7IdGenerator,
  onMayStart: startSoon,
  log: logLine,
  onError: errorLogOf("pull_request_review").errorLogger(
    "Error in the pull request review intake:",
  ),
});
// PR が閉じられた、着手していないレビューのタスクを、中止にする。PR を足す回の後に流す。
const cancelClosedPullRequestItems = createCancelClosedPullRequestItems({
  settings: settingsRepository,
  store: pullRequestIntakeStore,
  github: githubReviewPullRequests,
  workItems: repository,
  clock: systemClock,
  log: logLine,
  onError: errorLogOf("pull_request_review").errorLogger(
    "Error in the pull request review cancel:",
  ),
});
// 結果が出た、PR がマージされたか閉じられたレビューのタスクを、完了にする。PR を足す回の前に流す。
const finishClosedPullRequestItems = createFinishClosedPullRequestItems({
  settings: settingsRepository,
  store: pullRequestIntakeStore,
  github: githubReviewPullRequests,
  workItems: repository,
  clock: systemClock,
  log: logLine,
  onError: errorLogOf("pull_request_review").errorLogger(
    "Error in the pull request review finish:",
  ),
});
// ファクトリーが Issue に書くコメント(足したことと、足さなかった理由の知らせ)を書く。Issue を足す回の後に流す。
const postIssueNotices = createPostIssueNotices({
  settings: settingsRepository,
  store: issueIntakeStore,
  github: githubIssues,
  clock: systemClock,
  pause: (ms) => Bun.sleep(ms),
  log: logLine,
  onError: errorLogOf("issue_intake").errorLogger(
    "Error in the Issue notices:",
  ),
});
// 元の Issue を閉じる。足してある予定だけを行うので、設定の「Issue からの追加」が切れていても動く。Issue にコメントを書く回の後に流す。
const closeIssues = createCloseIssues({
  store: issueClosureStore,
  github: githubIssues,
  clock: systemClock,
  pause: (ms) => Bun.sleep(ms),
  log: logLine,
  onError: errorLogOf("issue_intake").errorLogger(
    "Error in closing the Issues:",
  ),
});
// マージで完了したタスクの、元の Issue が開いたまま残っていないかを確かめる。GitHub には何も書かない。設定の「Issue からの追加」が切れていても動く。Issue を閉じる回の後に流す。
const checkLeftoverIssues = createCheckLeftoverIssues({
  store: issueLeftoverStore,
  github: githubIssues,
  clock: systemClock,
  log: logLine,
});
// エージェントが書いた Markdown を、GitHub に書く文にする。返信とレビューの投稿が使う。
const postTextPreparer = createPostTextPreparer();
// ファクトリーの返信を、GitHub に投稿する。本文に出してはいけない、この Mac のパスと名前は、`local` で決めて渡す。
const postGithubReplies = createPostGithubReplies({
  settings: settingsRepository,
  store: replyPostStore,
  comments: githubComments,
  replies: githubReplies,
  leaks: leakScanner,
  runs: runRepository,
  local,
  markdown: postTextPreparer,
  clock: systemClock,
  pause: (ms) => Bun.sleep(ms),
  idGenerator: uuidV7IdGenerator,
  log: logLine,
  onFailure: errorLogOf("github_replies").countError,
});
// ファクトリーの指摘への返信を受けて、レビューのタスクを、もう一度レビューにする。GitHub に書くのは、受け取った返信への目のリアクションだけである。PR のレビューの見張りの最後の段で流す。
const startPullRequestRereviews = createStartPullRequestRereviews({
  settings: settingsRepository,
  store: reviewReplyStore,
  reviewPosts: reviewPostStore,
  github: githubReviewReplies,
  comments: githubComments,
  reactions: githubReactions,
  clock: systemClock,
  pause: (ms) => Bun.sleep(ms),
  onMayStart: startSoon,
  log: logLine,
  onError: errorLogOf("pull_request_review").errorLogger(
    "Error in the pull request re-review:",
  ),
});
// 画面の API と MCP の入口が、同じ追加のユースケースを使う。入口は、それぞれの presentation が決めて渡す。
// MCP の入口の追加は、入口を `mcp` に決め、終わっていないタスクの数に上限を掛ける。画面の入口は、上限を受けない。
const addWorkItem = createAddWorkItem({
  workRequestsDelegated: () => settingsRepository.get().mcpWorkRequests,
  repository,
  products: productRepository,
  clock: systemClock,
  idGenerator: uuidV7IdGenerator,
  // パターンを選ばずに足したタスクを、次の間隔を待たずに判断する。
  onJudgementWaiting: routePatternsSoon,
});
// 登録の前の確かめ。画面の API と MCP の入口が、同じものを使う。登録の前の確かめどうしは、サーバーで1つずつ流れる。
const checkWorkItemReadiness = createCheckWorkItemReadiness({
  // 追加と同じ決まりで入力を確かめる。
  assembler: createWorkItemAssembler({
    products: productRepository,
    clock: systemClock,
    idGenerator: uuidV7IdGenerator,
  }),
  products: productRepository,
  status: factoryStatus,
  codexLogin,
  runs: runRepository,
  workItems: repository,
  settings: settingsRepository,
  clock: systemClock,
  hold: factoryHold,
  inFlight: inFlightWork,
  agent: agentRunner,
  extensions: extensionStore,
  scratch: createScratchSpaces({
    dir: dirs.scratch,
    ids: uuidV7IdGenerator,
  }),
  factoryStage: FACTORY_STAGE,
  format: READINESS_FORMAT,
  ids: uuidV7IdGenerator,
  log: logLine,
  logError: errorLogOf("readiness_check").logError,
});
// 設定を変えるユースケースは、入口ごとに1つ作る。入口は、設定の履歴に書く。
function updateFactorySettingsFrom(entry: "api" | "mcp") {
  return createUpdateFactorySettings({
    settings: settingsRepository,
    products: productRepository,
    entry,
    // スリープの防止の設定を変えたとき、15秒ごとの確かめを待たずに合わせる。
    onSaved: reconcileKeepAwake,
    onMayStart: startSoon,
    // Issue からの追加を入れたときと、ラベルの接頭辞を変えたとき、間隔を待たずに Issue を読み、足りないラベルを作る。
    onIssueIntakeChanged: issueIntakeSoon,
    // PR のレビューを入れたときと、ラベルの接頭辞を変えたとき、間隔を待たずに PR を読み、足りないラベルを作る。
    onPullRequestReviewChanged: pullRequestReviewSoon,
    // マージした PR の監査を入れたとき、次の回を待たずに、監査を足すかを調べる。抜き取りの1日の数は、記録から数えるので、入れ切りを繰り返しても、抜き取りは増えない。
    onMergedAuditEnabled: mergedAuditSoon,
    // 中止した作業を残す日数を短くしたとき、次の回を待たずに、期間を過ぎたものを片付ける。
    onCanceledWorkShortened: cleanUpSoon,
  });
}
// 画面と CLI は、同じ API を通る。サーバーからは、見分けられない。
const updateFactorySettings = updateFactorySettingsFrom("api");
// MCP の入口の、自動進行を入れて止める操作。設定の履歴に、入口 `mcp` を残す。
const mcpUpdateSettings = updateFactorySettingsFrom("mcp");
// 画面の API、MCP の入口、「PR を閉じてやり直す」が、同じやり直すを使う。
const retryWorkItem = createRetryWorkItem({
  workItems: repository,
  splits: workItemSplitRepository,
  runs: runRepository,
  inputRequests: inputRequestRepository,
  git,
  cleanups: runCleanupRepository,
  control,
  dirs,
  clock: systemClock,
  documentApprovalDelegated: () => settingsRepository.get().mcpDocumentApproval,
  resultAnswersDelegated: () => settingsRepository.get().mcpResultAnswers,
  // やり直して着手待ちに戻ったタスクは、判断をやり直す。次の間隔を待たずに流す。
  onRetried: routePatternsSoon,
});
// 画面の API と、拡張リポジトリを新しく作る操作が、同じ結ぶ道を使う。
const setProductExtension = createSetProductExtension({
  repository: productRepository,
  github: githubRepositories,
  extensionChecks: productExtensionChecks,
  blocks,
  onMayStart: startSoon,
});
// 人が頼んでいない作業を、今は始められない理由。詳細の衝突の知らせが、並んでいる依頼が始まるかを決めるのと、一覧と詳細が、レビューを待つ衝突を人の番から外すのに使う。
// 着手の確かめと、人の出番が使うのと同じ決め(`automatedWorkIdle`)である。
function automatedIdle() {
  return automatedWorkIdle(idleFacts());
}
// 新しい作業を始めない、ファクトリー全体の理由。着手の確かめと同じ関数で決める。
function factoryStops(humanWork: boolean) {
  const { settings, paused } = idleFacts();
  return factoryStopsOf(
    {
      hold: factoryHold,
      update: updateRun,
      runs: runRepository,
      control,
      status: factoryStatus,
      clock: systemClock,
    },
    { humanWork, settings, paused },
  );
}
function idleFacts() {
  return {
    rateLimit: factoryStatus.lastRateLimit(),
    settings: settingsRepository.get(),
    paused: livePausedRuns({ runs: runRepository, workItems: repository }),
    now: systemClock.now(),
  };
}
// レビューの指摘の、直し方の進み具合。結果の指摘ごとの印と、人の出番から外す判断(一覧、通知)が、同じ読みを使う。
const findingFixProgress = createFindingFixProgress({
  entries: createSqliteFindingFixStore(db),
  handoffs: reviewHandoffStore,
  fixRereviews: fixRereviewStore,
  changeRequests: changeRequestRepository,
  workItems: repository,
  pullRequests: pullRequestIntakeStore,
  origins: reviewLinks,
  runs: runRepository,
  clock: systemClock,
  settings: settingsRepository,
  findingHolds: findingFixHolds,
  factoryStops,
  onError: errorLogOf("review_fix").errorNameLogger(
    "Error in the fix state of the review findings:",
  ),
});
// 指摘のなかったレビューを、GitHub に書き終えたとき、ファクトリーが完了にする。投稿の段が呼ぶ。人の出番の判断が、投稿の片づきを待つタスクを除くのにも使う。
// 指摘の修正を待っているかは、人の出番から外す判断と同じ読みで決める。
const cleanReviews = createCleanReviewCompletion({
  workItems: repository,
  runs: runRepository,
  pullRequests: pullRequestIntakeStore,
  posts: reviewPostStore,
  findingFixes: findingFixProgress,
  settings: settingsRepository,
  clock: systemClock,
  log: logLine,
  onError: errorLogOf("pull_request_review").errorNameLogger(
    "Error in finishing a review item that found nothing:",
  ),
});
// 確認待ちの PR が、レビューと修正依頼と CI の失敗の扱いの何を待っているか。確かめられる PR の一覧と、タスクの一覧と、タスクの詳細が、同じ読みを使う。
const pullRequestWaits = createPullRequestWaits({
  workItems: repository,
  products: productRepository,
  runs: runRepository,
  changeRequests: changeRequestRepository,
  inputRequests: inputRequestRepository,
  fixRereviews: fixRereviewStore,
  settings: settingsRepository,
  blocks,
  findingHolds: findingFixHolds,
  reviewHold: queuedReviewHold,
  reviewLinks,
  pullRequests: pullRequestIntakeStore,
  conflicts: pullRequestConflicts,
  findingFixes: findingFixProgress,
  cleanReviews,
  automatedIdle,
  factoryStops,
  overlapOf: (origin) =>
    occupancyWaitOfFix(
      {
        runs: runRepository,
        control,
        workItems: repository,
        pullRequests: pullRequestIntakeStore,
        usesDocker,
        dockerProblem: () => dockerCheck.problem(),
        sandboxes: sandboxRecords,
      },
      origin,
      settingsRepository.get(),
    ),
  clock: systemClock,
  ciRepair: currentCiRepair,
  onError: errorLogOf("factory_status").errorNameLogger(
    "Error in the waits of the pull requests:",
  ),
});
// CI の失敗を直し始める前に、PR のレビューが片づいているか。見張りと、並べた修正の着手の確かめが、同じものを使う。
const ciReviewHold = createCiReviewHold({
  waits: pullRequestWaits,
  reviewHold: reviewResolutionHold,
  findingFixes: findingFixProgress,
  reviewLinks,
  runs: runRepository,
  settings: settingsRepository,
  clock: systemClock,
  onError: errorLogOf("ci_repair").errorNameLogger(
    "Error in the reviews of a failed CI:",
  ),
});
// 確認待ちの PR の、CI の失敗の原因を分け、PR に関わらない失敗を1回だけ流し直し、PR の変更か、既定のブランチとの組み合わせが原因の失敗に、修正の依頼を並べる。見張り(`watchFailedCi`)が流す。コードは変えない。
const repairFailedCi = createRepairFailedCi({
  status: factoryStatus,
  codexLogin,
  runs: runRepository,
  workItems: repository,
  settings: settingsRepository,
  clock: systemClock,
  hold: factoryHold,
  inFlight: inFlightWork,
  agent: agentRunner,
  extensions: extensionStore,
  scratch: createScratchSpaces({
    dir: dirs.scratch,
    ids: uuidV7IdGenerator,
  }),
  factoryStage: FACTORY_STAGE,
  currentRepair: currentCiRepair,
  ciRepairs: ciRepairStore,
  ci: pullRequestCi,
  conflicts: pullRequestConflicts,
  conflictNeedsPerson: (workItemId, originRunId) =>
    conflictNeedsPerson(
      {
        conflicts: pullRequestConflicts,
        changeRequests: changeRequestRepository,
        settings: settingsRepository,
        findingHolds: findingFixHolds,
        blocks,
        automatedIdle,
      },
      workItemId,
      originRunId,
    ),
  changeRequests: changeRequestRepository,
  reviewHold: ciReviewHold,
  onMayStart: startSoon,
  factoryStops,
  ciJobs: githubCiJobs,
  jobLogs: githubReviewPullRequests,
  pullRequests,
  git,
  gitTurn,
  backoff: pullRequestBackoff,
  format: CI_DIAGNOSIS_FORMAT,
  ids: uuidV7IdGenerator,
  log: logLine,
  logError: errorLogOf("ci_repair").logError,
});
// 再レビューが片づいたと判断した、前の指摘のスレッドを、解決する。レビューの投稿の回の中で流す。
const resolveSettledReviewThreads = createResolveSettledReviewThreads({
  settings: settingsRepository,
  store: reviewThreadResolveStore,
  comments: githubComments,
  replies: githubReplies,
  clock: systemClock,
  pause: (ms) => Bun.sleep(ms),
  log: logLine,
  onFailure: errorLogOf("pull_request_review").countError,
});
// 新しいレビューに置き換わった、前のレビューの本文を隠す。レビューの投稿の回の中で流す。
const hideSupersededReviews = createHideSupersededReviews({
  settings: settingsRepository,
  store: createSqliteSupersededReviewStore(db),
  replies: githubReplies,
  clock: systemClock,
  pause: (ms) => Bun.sleep(ms),
  log: logLine,
});
// レビューの結果を、GitHub に1つのレビューとして書く。PR のレビューの見張りの最後の段で流す。
// 書く先は、保存した記録だけで決める。本文に出してはいけない、この Mac のパスと名前は、返信の投稿と同じ値を渡す。
const postPullRequestReviews = createPostPullRequestReviews({
  settings: settingsRepository,
  store: reviewPostStore,
  pullRequests: githubReviewPullRequests,
  reviews: githubReviews,
  leaks: leakScanner,
  workItems: repository,
  products: productRepository,
  local,
  markdown: postTextPreparer,
  cleanReviews,
  unhandedFindings: createFindUnhandedFindings({
    store: reviewHandoffStore,
    workItems: repository,
    pullRequests: pullRequestIntakeStore,
    origins: reviewLinks,
    runs: runRepository,
    clock: systemClock,
  }),
  resolveThreads: resolveSettledReviewThreads,
  hideSuperseded: hideSupersededReviews,
  clock: systemClock,
  pause: (ms) => Bun.sleep(ms),
  idGenerator: uuidV7IdGenerator,
  log: logLine,
  onFailure: errorLogOf("pull_request_review").countError,
});
// ファクトリーが作った PR のレビューの指摘を、元のタスクの修正に渡す。PR のレビューの見張りの、投稿の後の段で流す。GitHub には、何も書かない。
const handOffReviewFindings = createHandOffReviewFindings({
  settings: settingsRepository,
  holds: findingFixHolds,
  carried: (workItemId, originRunId) =>
    carriedEntries(
      {
        changeRequests: changeRequestRepository,
        runs: runRepository,
        idGenerator: uuidV7IdGenerator,
      },
      workItemId,
      originRunId,
    ),
  store: reviewHandoffStore,
  workItems: repository,
  pullRequests: pullRequestIntakeStore,
  origins: reviewLinks,
  runs: runRepository,
  github: githubReviewPullRequests,
  // 「レビューの投稿」が切れていたり、投稿しなかったレビューを、投稿と同じ関所にかける。
  textGate: createReviewTextGate({
    markdown: postTextPreparer,
    local,
    leaks: leakScanner,
  }),
  products: productRepository,
  clock: systemClock,
  ids: uuidV7IdGenerator,
  onMayStart: startSoon,
  log: logLine,
  onError: errorLogOf("review_fix").errorLogger(
    "Error in handing off the review findings:",
  ),
  countError: errorLogOf("review_fix").countError,
});
// 渡した指摘を直す修正の実行が push した後に、レビューのタスクを、もう一度レビューにする。GitHub には書かない。PR のレビューの見張りの、指摘を渡す段の後で流す。
const startFixRereviews = createStartFixRereviews({
  settings: settingsRepository,
  store: fixRereviewStore,
  runs: runRepository,
  waits: fixRereviewWaits,
  workItems: repository,
  products: productRepository,
  github: githubReviewPullRequests,
  pullRequests,
  git,
  clock: systemClock,
  onMayStart: startSoon,
  log: logLine,
  onError: errorLogOf("review_fix").errorLogger(
    "Error in the re-review after the fix:",
  ),
  countError: errorLogOf("review_fix").countError,
});
// 失敗した実行を読む。画面の API と MCP の入口の報告と、再発防止の見張りが、同じものを使う。
const repeatedFailureSource = createSqliteRepeatedFailureSource(db);
// データのフォルダの、最後に測れた大きさ。
const workspaceUsageFile = createWorkspaceUsageFile(
  join(dirname(dirs.repos), "workspace-usage.json"),
);
const metricsSource = createSqliteMetricsSource(db);
const getMetrics = createGetMetrics({ source: metricsSource });
const getSeriesMetrics = createGetSeriesMetrics({ source: metricsSource });
// 点検の流し方。人だけが、画面で決める。
const scheduledCheckStore = createSqliteScheduledCheckStore(db, {
  clock: systemClock,
  entry: "api",
});
// 点検が見つけた問題と、足したタスク。
const scheduledCheckProblems = createSqliteScheduledCheckProblemStore(db);
const listScheduledChecks = createListScheduledChecks({
  products: productRepository,
  store: scheduledCheckStore,
  rounds: scheduledCheckRounds,
  configs: repositoryConfigs,
});
// 点検の登録を、着手の確かめと同じ記憶に読み直す。
const refreshConfig = createRefreshConfig({
  checkRepository,
  configs: repositoryConfigs,
  blocks,
  gitTurn,
});
// 追加のダイアログと、プロダクトの設定の画面の行が、同じ決まりで初期設定の進み具合を読むために、1つを共有する。
const listRepositorySetups = createListRepositorySetups({
  products: productRepository,
  workItems: repository,
  configs: repositoryConfigs,
});
// 画面と CLI と MCP が、ファクトリーが止まった後に自分で再開する実行を、同じ決まりで読むために、1つを共有する。
const stopResumes = createStopResumes({
  runs: runRepository,
  settings: settingsRepository,
  blocks,
  clock: systemClock,
});
const onLineageError = errorLogOf("pull_request_review").errorNameLogger(
  "Error in finding the work that an item belongs to:",
);
// サブタスクの親。終わっていないタスクの一覧と、終わったタスクの一覧が、同じ読みを使う。
const parentOfWorkItem = createParentOf({
  repository,
  splits: workItemSplitRepository,
  onError: onLineageError,
});
const listWorkItems = createListWorkItems({
  splits: workItemSplitRepository,
  postMerge: postMergeWatchStore,
  clock: systemClock,
  repository,
  runs: runRepository,
  products: productRepository,
  changeRequests: changeRequestRepository,
  inputRequests: inputRequestRepository,
  blocks,
  conflicts: pullRequestConflicts,
  ciRepair: currentCiRepair,
  findingFixes: findingFixProgress,
  pullRequestWaits,
  issues: issueIntakeStore,
  stopResumes,
  factoryStops,
  cleanReviews,
  lineageOf: createWorkItemLineage({
    repository,
    parentOf: parentOfWorkItem,
    pullRequests: pullRequestIntakeStore,
    reviewLinks,
    audits: mergedAuditStore,
    onError: onLineageError,
  }),
});
// 読めない離席の行を飛ばしたときの記録。文は、行の ID と列の名前だけで、行の値を含まない。例外ではないので、内部エラーに数えない。
function unreadableAwayLogger(message: string): void {
  logError("Unreadable away record:", message);
}
// 離席。画面の API だけが使う。自動進行の入切は、設定の履歴に、画面の入口(`api`)として書く。
// 離席の幕の件数と、終えたときの要約は、同じ読み(`awayReader`)で決める。
const awayPeriods = createSqliteAwayPeriodRepository(db, {
  entry: "api",
  onUnreadable: unreadableAwayLogger,
});
const awayReader = createAwayReader({
  listWorkItems,
  products: productRepository,
  runs: runRepository,
  claimChecks: createSqlitePrClaimCheckRepository(db),
  splits: workItemSplitRepository,
  history: createSqliteAwayHistory(db, { onUnreadable: unreadableAwayLogger }),
  version: serverVersion,
  onError: errorLogOf("away").errorNameLogger("Error in the away:"),
});
const awayState = createAwayState({ periods: awayPeriods, reader: awayReader });
// 画面、CLI、MCP の入口と、アシスタントが、同じ読みを使う。
const getWorkItem = createGetWorkItem({
  itemOverviews: itemOverviewRepository,
  images: workItemImageRepository,
  ciRepairsOf,
  splits: workItemSplitRepository,
  repository,
  products: productRepository,
  runs: runRepository,
  inputRequests: inputRequestRepository,
  closures: issueClosureStore,
  leftovers: issueLeftoverStore,
  changeRequests: changeRequestRepository,
  issues: issueIntakeStore,
  postMerge: postMergeWatchStore,
  audits: mergedAuditStore,
  pullRequests: pullRequestIntakeStore,
  blocks,
  holds: commentIntakeHolds,
  backoff: commentIntakeBackoff,
  conflicts: pullRequestConflicts,
  automatedIdle,
  factoryStops,
  findingHolds: findingFixHolds,
  reviewHold: queuedReviewHold,
  reviewLinks,
  settings: settingsRepository,
  findingFixes: findingFixProgress,
  pullRequestWaits,
  fixRereviews: fixRereviewStore,
  clock: systemClock,
});
// 登録したデバイス。鍵の確かめと、設定の一覧と、人の出番が読む。
const phoneStore = createSqlitePhoneStore(db);
const getFactory = createGetFactory({
  codexLogin,
  ciRepair: currentCiRepair,
  version: serverVersion,
  updates: updateRun,
  githubIntake: githubIntakeStatus,
  away: awayState,
  settings: settingsRepository,
  status: factoryStatus,
  runs: runRepository,
  changeRequests: changeRequestRepository,
  posts: replyPostStore,
  conflicts: pullRequestConflicts,
  findingHolds: findingFixHolds,
  ci: pullRequestCi,
  pullRequestWaits,
  control,
  finishedRuns,
  workItems: repository,
  inputRequests: inputRequestRepository,
  products: productRepository,
  configs: repositoryConfigs,
  extensionChecks: productExtensionChecks,
  findingFixes: findingFixProgress,
  cleanReviews,
  issues: issueIntakeStore,
  postMerge: postMergeWatchStore,
  scheduledChecks: scheduledCheckRounds,
  surges: internalErrorSurgeStore,
  phones: phoneStore,
  blocks,
  state: startState,
  hold: factoryHold,
  processes: registry,
  work: inFlightWork,
  clock: systemClock,
  loginTimeoutMs: API_LOGIN_TIMEOUT_MS,
  log: logLine,
  onFailure: errorLogOf("factory_status").countError,
});
// 動いているチェックアウトの文書。アシスタントに渡すページと、道具が引く節を、同じものから読む。
const documentLibrary = createDocumentLibrary(join(REPOSITORY_ROOT, "docs"));
// アシスタントが読むタスク。見ているタスクと、道具が読むタスクで、同じものを使う。
const assistantWorkItems = {
  findIdByNumber: (number: number) => repository.findIdByNumber(number),
  getWorkItem,
  listRuns: (id: string) => runRepository.listByWorkItem(id),
};
const assistantMcpUrl = () =>
  `http://127.0.0.1:${server.port ?? PRODUCTION_PORT}${ASSISTANT_MCP_PATH}`;
// アシスタント。画面の質問に、今の状況と使い方のページから答える。質問ごとにエージェントを1回起こし、サーバーで1つずつ答える。
const answerQuestion = createAnswerQuestion({
  status: factoryStatus,
  codexLogin,
  runs: runRepository,
  workItems: repository,
  settings: settingsRepository,
  clock: systemClock,
  hold: factoryHold,
  inFlight: inFlightWork,
  agent: createAssistantByModel({
    claude: createAssistantRunner({
      command: "claude",
      ...agentDirs,
      clock: systemClock,
      registry,
      mcpUrl: assistantMcpUrl,
    }),
    codex: createCodexAssistant(codexRunner, assistantMcpUrl),
  }),
  scratch: createScratchSpaces({
    dir: dirs.scratch,
    ids: uuidV7IdGenerator,
  }),
  sessions: assistantSessions,
  library: documentLibrary,
  getFactory,
  listWorkItems,
  items: assistantWorkItems,
  ids: uuidV7IdGenerator,
  log: logLine,
  logError: errorLogOf("assistant").logError,
});
// デバイスの入口。ソケットの名前はポートで分けるので、待ち受けを始めた後に決まる(`PORT=0`)。`server` は、呼ばれた時点で読む。
const phoneSocket = () =>
  phoneSocketPath(resolveDataHome(process.env, homedir()), server.port ?? port);
// サーバーを起こした後に入れても見つかるよう、使うたびに探す。
const tailscaleCommand = () => resolveTailscaleCommand(process.env, existsSync);
const phoneTunnel: PhoneTunnel = {
  read: () => createTailscaleTunnel(tailscaleCommand(), phoneSocket()).read(),
};
const phoneEntry = createPhoneEntry({
  owners: createSqlitePhoneOwnerStore(db),
  phones: phoneStore,
  tunnel: phoneTunnel,
  // 鍵を求めない見本の画面では、開かない。画面だけを見られるよう、開いたことにする。
  listen: openAccess ? async () => undefined : () => listenForPhones(),
  logError: errorLogOf("phone").logError,
});
// デバイスの登録。受け付けの様子はメモリにだけ持つ。
const phoneStreams = createPhoneStreams();
const phoneRegistration = createPhoneRegistration({
  clock: systemClock,
  nextId: () => uuidV7IdGenerator.generate(),
  nextToken: randomToken,
  nextNumber: () => randomDigits(PHONE_NUMBER_DIGITS),
  hash: hashToken,
  matches: sameToken,
  phones: phoneStore,
});
// Mac の画面を、人が使っているか。使っている間に起きたことは、デバイスに送らない。
const screenPresence = createScreenPresence({
  clock: systemClock,
  away: () => awayPeriods.findOpen() !== undefined,
});
// デバイスへの通知。鍵は、初めて使うときに作る。デバイスを使わない人の Mac に、使わない鍵を残さないためである。
const phonePush = createPhonePush({
  clock: systemClock,
  subscriptions: createSqlitePhonePushStore(db),
  sender: createApplePushSender({
    identity: () => pushIdentityOf(server.port ?? port),
    timeoutMs: PHONE_PUSH_TIMEOUT_MS,
  }),
  notices: async () =>
    (await getFactory()).attention.map((entry) =>
      phoneNotificationContent(entry),
    ),
  enabledNotice: enabledNotificationContent("/"),
  origin: () => {
    const owner = phoneEntry.owner();
    return owner === null ? null : `https://${owner.host}`;
  },
  watched: () => screenPresence.watched(),
  log: logLine,
});
// 修正依頼と衝突の解消の依頼が使うもの。画面と CLI のユースケースと、MCP の入口のユースケースが、同じものを使う。
const changeRequestDeps = {
  workItems: repository,
  runs: runRepository,
  changeRequests: changeRequestRepository,
  clock: systemClock,
  idGenerator: uuidV7IdGenerator,
  onMayStart: startSoon,
};
const conflictResolutionDeps = {
  ...changeRequestDeps,
  conflicts: pullRequestConflicts,
};
const apiUseCases: ApiUseCases = {
  answerQuestion,
  noteScreenUse: () => screenPresence.used(),
  addWorkItem,
  checkWorkItemReadiness,
  listWorkItems,
  listFinishedWorkItems: createListFinishedWorkItems({
    repository,
    runs: runRepository,
    splits: workItemSplitRepository,
    parentOf: parentOfWorkItem,
  }),
  // 終わったタスクを、サブタスクを親にまとめて、仕事ごとに読む。画面の履歴と「最近終了したもの」だけが使う。
  listFinishedWorks: createListFinishedWorks({
    works: createSqliteFinishedWorkSource(db),
    repository,
    runs: runRepository,
    splits: workItemSplitRepository,
    parentOf: parentOfWorkItem,
    clock: systemClock,
  }),
  listOpenMatches: createListOpenMatches({
    matches: createSqliteOpenMatchSource(db),
    clock: systemClock,
  }),
  savedFilters: createSavedFilters({
    store: createSqliteSavedFilterStore(
      db,
      (value) => workFilter.safeParse(value).data,
    ),
    clock: systemClock,
    idGenerator: uuidV7IdGenerator,
  }),
  // マージで完了した後に、元の Issue が残っているタスク。MCP の入口には、GitHub への書き込みを任せる間だけ渡す。
  listLeftoverIssues: createListLeftoverIssues({
    leftovers: issueLeftoverStore,
    runs: runRepository,
    workItems: repository,
    issues: issueIntakeStore,
    splits: workItemSplitRepository,
    products: productRepository,
  }),
  getWorkItem,
  updateWorkItem: createUpdateWorkItem({
    workRequestsDelegated: () => settingsRepository.get().mcpWorkRequests,
    documentApprovalDelegated: () =>
      settingsRepository.get().mcpDocumentApproval,
    repository,
    products: productRepository,
    pullRequests: pullRequestIntakeStore,
    runs: runRepository,
    inputRequests: inputRequestRepository,
    clock: systemClock,
    // 人が、ファクトリーがパターンを選ぶタスクの文を直したら、次の間隔を待たずに、パターンを判断し直す。
    onJudgementWaiting: routePatternsSoon,
  }),
  deleteWorkItem: createDeleteWorkItem({
    repository,
    patternJudging: routeWorkItemPatterns,
    clock: systemClock,
  }),
  restoreWorkItem: createRestoreWorkItem({ repository, clock: systemClock }),
  moveWorkItem: createMoveWorkItem({ repository }),
  addProduct: createAddProduct({
    repository: productRepository,
    clock: systemClock,
    idGenerator: uuidV7IdGenerator,
  }),
  listProducts: createListProducts({ repository: productRepository }),
  listRepositorySetups,
  getProduct: createGetProduct({
    repository: productRepository,
    settings: settingsRepository,
    configs: repositoryConfigs,
    extensionChecks: productExtensionChecks,
    setups: listRepositorySetups,
  }),
  renameProduct: createRenameProduct({
    repository: productRepository,
    clock: systemClock,
  }),
  setProductIssueLabel: createSetProductIssueLabel({
    repository: productRepository,
    // プロダクトのラベルを変えたとき、間隔を待たずに Issue と PR を読み、足りないラベルを作る。
    onSaved: labelsChanged,
  }),
  setProductRunLimits: createSetProductRunLimits({
    repository: productRepository,
  }),
  deleteProduct: createDeleteProduct({
    repository: productRepository,
    clock: systemClock,
  }),
  restoreProduct: createRestoreProduct({ repository: productRepository }),
  addRepository: createAddRepository({
    repository: productRepository,
    github: githubRepositories,
    clock: systemClock,
    idGenerator: uuidV7IdGenerator,
    onMayStart: repositoryRegistered,
  }),
  removeRepository: createRemoveRepository({ repository: productRepository }),
  setProductExtension,
  createExtensionRepository: createCreateExtensionRepository({
    products: productRepository,
    creator: githubRepositoryCreator,
    hold: factoryHold,
    github: githubRepositories,
    // テンプレートのコミットの作者にする、利用者の git の名前とメールアドレスを読む。
    git,
    // テンプレートは、リポジトリを作る要求のたびに読む。本番も開発も、リポジトリの中から `src/server/main.ts` を直接動かすので、
    // リポジトリ直下からの相対で探す。読めなければ、その要求だけが何も作らずに断られる。起動は止めない。
    template: countTemplatePushFailures(
      createGitExtensionTemplate({
        directory: join(REPOSITORY_ROOT, "templates", "product-extension"),
        names: EXTENSION_TEMPLATE_FILES,
        sleep: (ms) => Bun.sleep(ms),
        env: process.env,
        timeoutMs: TEMPLATE_PUSH_TIMEOUT_MS,
        registry,
      }),
      errorLogOf("git_remote").countFailure,
    ),
    settings: settingsRepository,
    link: setProductExtension,
    clock: systemClock,
    log: (message) => {
      console.error(message);
    },
    logError: errorLogOf("repositories").logError,
  }),
  clearProductExtension: createClearProductExtension({
    repository: productRepository,
    blocks,
    onMayStart: startSoon,
  }),
  recheckProductExtension: createRecheckProductExtension({
    products: productRepository,
    extensionChecks: productExtensionChecks,
    blocks,
    gitTurn,
    onMayStart: startSoon,
  }),
  restoreRepository: createRestoreRepository({
    repository: productRepository,
    github: githubRepositories,
    clock: systemClock,
    idGenerator: uuidV7IdGenerator,
    onMayStart: repositoryRegistered,
  }),
  listAllScheduledChecks: createListAllScheduledChecks({
    products: productRepository,
    list: listScheduledChecks,
  }),
  listScheduledChecks,
  refreshScheduledChecks: createRefreshScheduledChecks({
    products: productRepository,
    refreshConfig,
  }),
  saveScheduledCheck: createSaveScheduledCheck({
    products: productRepository,
    store: scheduledCheckStore,
    refreshConfig,
    calendar: systemCalendar,
    clock: systemClock,
    idGenerator: uuidV7IdGenerator,
  }),
  deleteScheduledCheck: createDeleteScheduledCheck({
    store: scheduledCheckStore,
  }),
  requestScheduledCheck: createRequestScheduledCheck({
    list: listScheduledChecks,
    rounds: scheduledCheckRounds,
    problems: scheduledCheckProblems,
    clock: systemClock,
    onRequested: scheduledChecksSoon,
  }),
  recheckRepository: createRecheckRepository({
    products: productRepository,
    checkRepository,
    configs: repositoryConfigs,
    blocks,
    gitTurn,
    onMayStart: startSoon,
  }),
  listRepositoryCandidates: createListRepositoryCandidates({
    cache: createSqliteRepositoryCandidateCache(db),
    github: githubRepositories,
    products: productRepository,
    clock: systemClock,
    log: logLine,
  }),
  getFactory,
  getMetrics,
  // 統計の絞り込みで選べるリポジトリ。画面だけが読む。
  getRunRepositories: createGetRunRepositories({ source: metricsSource }),
  getMetricsSeries: createGetMetricsSeries({
    // 区切りの日付を、`GET /metrics` と同じ規則で期間にする。
    getSeriesMetrics: (ranges, scope) =>
      getSeriesMetrics(
        ranges.map(({ since, until }) => jstPeriod(since, until)),
        scope,
      ),
    clock: systemClock,
  }),
  getRepeatedFailures: createGetRepeatedFailures({
    source: repeatedFailureSource,
    grouping: { byCheck: true },
  }),
  // 監査の提案の一覧を読む。MCP の入口には渡さない。
  getAuditProposals: createGetAuditProposals({ proposals: auditProposalStore }),
  // 案1つと、案を挙げた指摘の文を読む。画面の詳細だけが呼ぶ。MCP の入口には渡さない。
  getAuditProposal: createGetAuditProposal({ proposals: auditProposalStore }),
  // 設定の履歴を読む。書くのは、設定とプロダクトの保存先である。MCP の入口には渡さない。
  listSettingChanges: createListSettingChanges({
    repository: createSqliteSettingChangeRepository(db),
  }),
  updateFactorySettings,
  // 離席を始める。切れている自動進行を入れ、設定を保存したときと同じように、着手を確かめるよう知らせる。
  startAway: createStartAway({
    periods: awayPeriods,
    reader: awayReader,
    ids: uuidV7IdGenerator,
    clock: systemClock,
    version: serverVersion,
    onSaved: reconcileKeepAwake,
    onMayStart: startSoon,
  }),
  // 離席を終える。離席が入れた自動進行を切に戻す。
  returnFromAway: createReturnFromAway({
    periods: awayPeriods,
    reader: awayReader,
    clock: systemClock,
    onSaved: reconcileKeepAwake,
  }),
  getLastAway: awayState.last,
  // 設定の「データの場所」が読む。場所と DB の量と空きと、データのフォルダの前に測れた量は、すぐに答える。今の量は、測り終えてから答える。MCP の入口には渡さない。
  getDataLocation: createGetDataLocation({
    source: createDataLocationSource({
      databasePath,
      workspaceDir: dirname(dirs.repos),
    }),
    store: workspaceUsageFile,
    cleanups: runCleanupRepository,
  }),
  // 設定の「Docker」のページと、`afktory setup` が読む。MCP の入口には渡さない。
  getDockerOverview: createGetDockerOverview({
    workItems: repository,
    runs: runRepository,
    docker: sandboxEntry &&
      sandboxReads && {
        ...sandboxReads,
        tool: createSbxTool({ ...sandboxEntry, registry }),
        readiness: dockerReadiness,
      },
  }),
  getWorkspaceUsage: createGetWorkspaceUsage({
    store: workspaceUsageFile,
    meter: createWorkspaceMeter({
      // データのフォルダには、DB やログイン、人が置いたものが入りうる。大きくなる3つだけを測る。
      dirs: [dirs.repos, dirs.runs, dirs.scratch],
      env: process.env,
      timeoutMs: WORKSPACE_USAGE_TIMEOUT_MS,
      registry,
    }),
    clock: systemClock,
  }),
  // 更新の準備のために、新しい作業の開始を止める。止めたときもやめたときも、着手の確かめを急がせる。MCP の入口には渡さない。
  setFactoryHold: createSetFactoryHold({
    hold: factoryHold,
    onMayStart: startSoon,
  }),
  clearFactoryHold: createClearFactoryHold({
    hold: factoryHold,
    onMayStart: startSoon,
  }),
  reserveUpdate: async () => {
    const result = await updateRun.reserve();
    // 答えを返し終えてから、予約を見る。この要求も、数える仕事(`InFlightWork`)なので、返す前に見ると、動いている作業に見える。
    if (result.ok) setTimeout(watchUpdate, 0);
    return result;
  },
  cancelUpdate: updateRun.cancel,
  listRuns: createListRuns({
    runs: runRepository,
    changeRequests: changeRequestRepository,
    posts: replyPostStore,
    reviewPosts: reviewPostStore,
    threadResolves: reviewThreadResolveStore,
    handoffs: reviewHandoffStore,
    prePrReviews: prePrReviewRepository,
    runLaunches: runLaunchRepository,
    runRecordings: runRecordingRepository,
    runScreenshots: runScreenshotsRepository,
    runRequirements: runRequirementsRepository,
    requirementsRedos: requirementsRedoRepository,
    runDesigns: runDesignRepository,
    designRefutations: designRefutationRepository,
    designRedos: designRedoRepository,
    mockupRevisions: mockupRevisionRepository,
    fixRereviews: fixRereviewStore,
    findingFixes: findingFixProgress,
    fixRereviewWaits,
    settings: settingsRepository,
    inputRequests: inputRequestRepository,
    workItems: repository,
    stopResumes,
    clock: systemClock,
  }),
  retryWorkItem,
  // 人か、任せたエージェントが選んだときだけ、PR を閉じる。MCP の入口には、GitHub への書き込みを任せる間だけ渡す。閉じた後の「やり直す」は、上の `retryWorkItem` をそのまま使う。
  closeAndRetryWorkItem: createCloseAndRetryWorkItem({
    workItems: repository,
    runs: runRepository,
    changeRequests: changeRequestRepository,
    pullRequests,
    hold: factoryHold,
    finishReviews: finishReviewItemsOfPullRequest,
    retry: retryWorkItem,
    clock: systemClock,
    onError: errorLogOf("pull_request_sync").errorLogger(RUNNER_ERROR),
  }),
  // 人か、任せたエージェントが選んだときだけ、PR を閉じて中止にする。MCP の入口には、GitHub への書き込みを任せる間だけ渡す。worktree の片付けは、PR の取り込みと同じ道で行う。
  closeAndCancelWorkItem: createCloseAndCancelWorkItem({
    workItems: repository,
    runs: runRepository,
    changeRequests: changeRequestRepository,
    pullRequests,
    hold: factoryHold,
    finishReviews: finishReviewItemsOfPullRequest,
    git,
    cleanups: runCleanupRepository,
    dirs,
    clock: systemClock,
    onError: errorLogOf("pull_request_sync").errorLogger(RUNNER_ERROR),
  }),
  // 人か、任せたエージェントが選んだときだけ、確認待ちの調査とレビューの結果と、マージのコミットの CI が失敗したか終わらないタスクを、完了にする。MCP の入口には、結果の確認と回答を任せる間だけ渡す。
  confirmWorkItem: createConfirmWorkItem({
    workItems: repository,
    runs: runRepository,
    postMerge: postMergeWatchStore,
    clock: systemClock,
  }),
  // ラベルを付けた Issue と PR を、次の間隔を待たずに読むよう、見張りに頼む。画面、CLI、MCP の入口が呼ぶ。
  readGithubNow: createReadGithubNow({
    settings: settingsRepository,
    status: githubIntakeStatus,
    requestIssues: issueIntakeSoon,
    requestPullRequests: pullRequestReviewSoon,
  }),
  // 人が「監査する」を押したときと、任せたエージェントが頼んだときに、完了したタスクの、マージした PR の監査を足す。MCP の入口には、作業の依頼を任せる間だけ、監査の数の上限を掛けて渡す。設定の「マージした PR の監査」には従わない。人が押したことが、この1件の同意だからである。
  requestMergedAudit: createRequestMergedAudit({
    workItems: repository,
    postMerge: postMergeWatchStore,
    products: productRepository,
    audits: mergedAuditStore,
    clock: systemClock,
    idGenerator: uuidV7IdGenerator,
  }),
  // 人が「GitHub に投稿する」を押したときと、任せたエージェントが頼んだときに、投稿していないレビューを、あとから投稿するよう頼む。MCP の入口には、GitHub への書き込みを任せる間だけ渡す。書くのは、見張りの投稿の段である。
  requestReviewPost: createRequestReviewPost({
    settings: settingsRepository,
    workItems: repository,
    store: reviewPostStore,
    github: githubReviewPullRequestsForRequest,
    clock: systemClock,
    onRequested: pullRequestReviewSoon,
  }),
  // 人が「もう一度レビューする」を押したときと、任せたエージェントが頼んだときに、省いて完了にした再レビューを始める。MCP の入口には、作業の依頼を任せる間だけ渡す。費用のかかる再レビューを、任せていないエージェントに始めさせないためである。
  requestRereview: createRequestRereview({
    settings: settingsRepository,
    store: fixRereviewStore,
    runs: runRepository,
    workItems: repository,
    products: productRepository,
    github: githubReviewPullRequestsForRequest,
    pullRequests,
    clock: systemClock,
    onMayStart: startSoon,
    log: logLine,
  }),
  // 人か、任せたエージェントが、元の Issue の変化を確認済みにするときだけ。MCP の入口には、結果の確認と回答を任せる間だけ渡す。知らせは、人に文を見せるためにあるので、任せていないエージェントが消せると隠せてしまう。
  acknowledgeIssueChanges: createAcknowledgeIssueChanges({
    workItems: repository,
    issues: issueIntakeStore,
    // 人が見ていない変化を残したとき、見張りの回をすぐ流して、数を直す。
    requestRound: issueIntakeSoon,
  }),
  // 人か、任せたエージェントが補足を渡したときだけ、入力待ちのタスクを続ける。MCP の入口には、結果の確認と回答を任せる間だけ渡す。
  continueWorkItem: createContinueWorkItem({
    workItems: repository,
    runs: runRepository,
    inputRequests: inputRequestRepository,
    git,
    dirs,
    clock: systemClock,
    onMayStart: startSoon,
  }),
  // 人か、任せたエージェントが選んだときだけ、手つかずで止まった入力待ちのタスクを、変更不要で完了にする。MCP の入口には、結果の確認と回答を任せる間だけ渡す。
  completeNoChange: createCompleteNoChange({
    workItems: repository,
    runs: runRepository,
    inputRequests: inputRequestRepository,
    git,
    dirs,
    clock: systemClock,
    onMayClose: issueIntakeSoon,
  }),
  // 人か、任せたエージェントが選んだときだけ、マージの後に残った元の Issue を、閉じるか残す。MCP の入口には、GitHub への書き込みを任せる間だけ渡す。GitHub に書くのは、見張りの閉じる段である。
  decideLeftoverIssue: createDecideLeftoverIssue({
    workItems: repository,
    leftovers: issueLeftoverStore,
    closures: issueClosureStore,
    issues: issueIntakeStore,
    splits: workItemSplitRepository,
    products: productRepository,
    clock: systemClock,
    onMayClose: issueIntakeSoon,
  }),
  holdWorkItem: createHoldWorkItem({
    workItems: repository,
    clock: systemClock,
  }),
  releaseWorkItem: createReleaseWorkItem({
    workItems: repository,
    clock: systemClock,
  }),
  pauseWorkItem: createPauseWorkItem({
    workItems: repository,
    runs: runRepository,
    control,
    clock: systemClock,
  }),
  resumeWorkItem: createResumeWorkItem({
    workItems: repository,
    runs: runRepository,
    runRequirements: runRequirementsRepository,
    runDesigns: runDesignRepository,
    clock: systemClock,
    onMayStart: startSoon,
  }),
  cancelWorkItem: createCancelWorkItem({
    workItems: repository,
    runs: runRepository,
    control,
    clock: systemClock,
    resultAnswersDelegated: () => settingsRepository.get().mcpResultAnswers,
  }),
  uncancelWorkItem: createUncancelWorkItem({
    workItems: repository,
    runs: runRepository,
    runRequirements: runRequirementsRepository,
    requirementsRedos: requirementsRedoRepository,
    runDesigns: runDesignRepository,
    designRedos: designRedoRepository,
    mockupRevisions: mockupRevisionRepository,
    git,
    dirs,
    clock: systemClock,
  }),
  // CI のファイルの変更で止めた実行の、一覧、中身、「承認して進める」。どれも複製から読む。
  // MCP の入口は、承認を任せる間だけ、一覧を土台にした読み(`createReadWorkflowChanges`)と、承認を使う。
  listCiFiles: createListCiFiles({ runs: runRepository, heldCiChanges, git }),
  readCiFile: createReadCiFile({ runs: runRepository, heldCiChanges, git }),
  // 設計に添えた画面のモックアップを返す。画面だけが読む。
  readDesignMockup: createReadDesignMockup({
    workItems: repository,
    runs: runRepository,
    designMockups: designMockupRepository,
  }),
  addWorkItemWithImages: createAddWorkItemWithImages({ add: addWorkItem }),
  readWorkItemImage: createReadWorkItemImage({
    workItems: repository,
    images: workItemImageRepository,
  }),
  removeWorkItemImage: createRemoveWorkItemImage({
    workItems: repository,
    images: workItemImageRepository,
  }),
  // 実行の操作の録画を返す。画面だけが読む。
  readRecording: createReadRecording({
    workItems: repository,
    runs: runRepository,
    runRecordings: runRecordingRepository,
    videos: recordingFiles,
    dirs,
  }),
  // 実装した画面の画像と、並べる見本を返す。画面だけが読む。
  readScreenshot: createReadScreenshot({
    workItems: repository,
    runs: runRepository,
    runScreenshots: runScreenshotsRepository,
    screenshotFiles,
    dirs,
  }),
  readScreenshotMockup: createReadScreenshotMockup({
    workItems: repository,
    runs: runRepository,
    runScreenshots: runScreenshotsRepository,
    designMockups: designMockupRepository,
  }),
  getRunSandbox: createGetRunSandbox({
    workItems: repository,
    runs: runRepository,
    sandboxes: sandboxReads,
  }),
  // 実行のエージェントの出力を、整えて返す。画面だけが読む。
  readWorkLog: createReadWorkLog({
    workItems: repository,
    runs: runRepository,
    logs: workLogReader,
    // エージェントの作業のフォルダは、リンクを解いたパスになる。
    dirs: { runs: realpathSync(dirs.runs) },
    calls: agentApiCalls,
    logError: errorLogOf("work_log").logError,
  }),
  approvePush: createApprovePush({
    workItems: repository,
    runs: runRepository,
    git,
    dirs,
    clock: systemClock,
    onMayStart: startSoon,
  }),
  approveGateDocument: createApproveGateDocument({
    workItems: repository,
    runs: runRepository,
    runRequirements: runRequirementsRepository,
    runDesigns: runDesignRepository,
    splits: workItemSplitRepository,
    idGenerator: uuidV7IdGenerator,
    git,
    dirs,
    clock: systemClock,
    onMayStart: startSoon,
  }),
  redoGateDocument: createRedoGateDocument({
    workItems: repository,
    runs: runRepository,
    runRequirements: runRequirementsRepository,
    requirementsRedos: requirementsRedoRepository,
    runDesigns: runDesignRepository,
    designRedos: designRedoRepository,
    settings: settingsRepository,
    products: productRepository,
    git,
    dirs,
    clock: systemClock,
    ids: uuidV7IdGenerator,
    onMayStart: startSoon,
  }),
  redoMockup: createRedoMockup({
    workItems: repository,
    runs: runRepository,
    runDesigns: runDesignRepository,
    mockupRevisions: mockupRevisionRepository,
    settings: settingsRepository,
    products: productRepository,
    git,
    dirs,
    clock: systemClock,
    onMayStart: startSoon,
  }),
  recordCloseReason: createRecordCloseReason({
    workItems: repository,
    runs: runRepository,
  }),
  // 依頼を並べ、着手の確かめを促す。実行は、着手の確かめが始める。
  requestChanges: createRequestChanges(changeRequestDeps),
  // 衝突の印がある PR にだけ、衝突の解消の依頼を並べる。実行の始め方は修正依頼と同じ。
  requestConflictResolution: createRequestConflictResolution(
    conflictResolutionDeps,
  ),
  withdrawChangeRequest: createWithdrawChangeRequest({
    workItems: repository,
    changeRequests: changeRequestRepository,
    clock: systemClock,
  }),
  signIn: createSignIn({
    nextCode: randomToken,
    matches: sameToken,
    // 鍵の用意は待ち受けより前か直後に済むので、要求が届くときには、必ずある。
    accessKey: () => {
      if (accessKey === undefined) {
        throw new Error("The access key is not ready");
      }
      return accessKey;
    },
    // 画面の URL は、要求の `Host` ではなく、自分が待ち受けるアドレスから作る。
    screenUrl: () => `http://127.0.0.1:${server.port ?? port}/`,
    opener: createSystemBrowser(openerCommand),
    clock: systemClock,
  }),
  phones: {
    ...phoneRegistration,
    ...createManagePhones({
      phones: phoneStore,
      registration: phoneRegistration,
      entry: phoneEntry,
      tunnel: phoneTunnel,
      onRemoved: (id) => {
        phoneStreams.cut(id);
      },
    }),
    tunnelCommand: (kind) =>
      phoneTunnelCommand(kind, tailscaleCommand(), phoneSocket()),
  },
};
// 鍵をまだ読めていなければ、どの値も断る。
const authorize = openAccess
  ? undefined
  : (token: string) => accessKey !== undefined && sameToken(token, accessKey);
// 画像を受けない入口の、本文の上限。長さの分からない要求は組み直すので、idleTimeout も、これを通して外す。
const bodyLimit = createBodyLimit();
// 長く待つ要求だけ、検査と鍵の確かめを通った後に、idleTimeout を外す(`createApi`)。`server` は、下で待ち受けを始めた後に読む。
// 待つ長さは、gh を止める `GH_LIMITS` の `list.timeoutMs` と `timeoutMs`、`du` を止める `WORKSPACE_USAGE_TIMEOUT_MS` などが決める。
const api = createApi(apiUseCases, {
  authorize,
  liftIdleTimeout: (request) => bodyLimit.liftIdleTimeout(server, request),
  // 状態を変える要求を、答えを返し終えるまで、動いているものとして数える。
  inFlight: inFlightWork,
  logError: errorLogOf("api").logError,
});
// 利用者の別の Claude が使う MCP の入口。画面だけに残す操作は渡さない(`McpUseCases`)。
// 自動進行は、止める関数と入れる関数を渡す。入れる関数は、作業の依頼を任せる間だけ呼ばれる。予算と上限の変更は、型の上でできない。
// GitHub への書き込み(PR を閉じる、レビューの投稿の依頼、残った Issue の扱い)の関数は、その書き込みを任せる間だけ呼ばれる。
// CI のファイルの変更の push を許す関数は、その承認を任せる間だけ呼ばれる。
// 本文を読み終えた要求だけ、idleTimeout を外す。`server` は、下で待ち受けを始めた後に読む。
const mcp = createMcp(
  {
    // MCP の入口だけ、確かめの数を抑える。画面と CLI は、同じ確かめを数えずに使う。
    checkWorkItemReadiness: createCheckMcpWorkItemReadiness({
      check: apiUseCases.checkWorkItemReadiness,
      clock: systemClock,
    }),
    listWorkItems: apiUseCases.listWorkItems,
    listFinishedWorkItems: apiUseCases.listFinishedWorkItems,
    getWorkItem: apiUseCases.getWorkItem,
    listRuns: apiUseCases.listRuns,
    updateWorkItem: apiUseCases.updateWorkItem,
    moveWorkItem: apiUseCases.moveWorkItem,
    deleteWorkItem: createDeleteMcpWorkItem({
      delete: apiUseCases.deleteWorkItem,
      workItems: repository,
      splits: workItemSplitRepository,
    }),
    restoreWorkItem: apiUseCases.restoreWorkItem,
    retryWorkItem,
    holdWorkItem: apiUseCases.holdWorkItem,
    // 再発防止の保留は、承認を任せる間だけ解ける。解くことが、再発防止のタスクの承認のため。
    releaseWorkItem: createReleaseMcpWorkItem({
      release: apiUseCases.releaseWorkItem,
      workItems: repository,
      documentApprovalDelegated: () =>
        settingsRepository.get().mcpDocumentApproval,
    }),
    pauseWorkItem: apiUseCases.pauseWorkItem,
    resumeWorkItem: apiUseCases.resumeWorkItem,
    cancelWorkItem: apiUseCases.cancelWorkItem,
    uncancelWorkItem: apiUseCases.uncancelWorkItem,
    listProducts: apiUseCases.listProducts,
    getFactory: apiUseCases.getFactory,
    getMetrics: apiUseCases.getMetrics,
    getMetricsSeries: apiUseCases.getMetricsSeries,
    readGithubNow: apiUseCases.readGithubNow,
    // MCP の入口には、失敗した検証の名前で分けない読みだけを渡す。名前を、ここから先へ持ち越さない。
    getRepeatedFailuresByKind: createGetRepeatedFailures({
      source: repeatedFailureSource,
      grouping: { byCheck: false },
    }),
    addWorkItem: createAddMcpWorkItem({
      add: addWorkItem,
      settings: settingsRepository,
      workItems: repository,
    }),
    openItemLimit: () => settingsRepository.get().mcpOpenItemLimit,
    stopAutoRun: () => mcpUpdateSettings({ autoRun: false }),
    startAutoRun: () => mcpUpdateSettings({ autoRun: true }),
    workRequestsDelegated: () => settingsRepository.get().mcpWorkRequests,
    requestChanges: createRequestMcpChanges({
      ...changeRequestDeps,
      settings: settingsRepository,
    }),
    withdrawChangeRequest: apiUseCases.withdrawChangeRequest,
    requestConflictResolution: createRequestMcpConflictResolution({
      ...conflictResolutionDeps,
      settings: settingsRepository,
    }),
    requestRereview: apiUseCases.requestRereview,
    requestAudit: createRequestMcpAudit({
      request: apiUseCases.requestMergedAudit,
      settings: settingsRepository,
      workItems: repository,
    }),
    findWorkItemIdByNumber: (number) => repository.findIdByNumber(number),
    documentApprovalDelegated: () =>
      settingsRepository.get().mcpDocumentApproval,
    readDesignMockup: apiUseCases.readDesignMockup,
    approveGateDocument: apiUseCases.approveGateDocument,
    redoGateDocument: apiUseCases.redoGateDocument,
    redoMockup: apiUseCases.redoMockup,
    resultAnswersDelegated: () => settingsRepository.get().mcpResultAnswers,
    confirmWorkItem: apiUseCases.confirmWorkItem,
    continueWorkItem: apiUseCases.continueWorkItem,
    completeNoChange: apiUseCases.completeNoChange,
    acknowledgeIssueChanges: apiUseCases.acknowledgeIssueChanges,
    // 確認を待っているか、一緒に承認する要件、問いの選びと送る答えは、画面と同じ判断にする。
    gateRules: {
      gateOf,
      requirementsRunOf,
      unapprovedRequirementsOf,
      startingChoice,
      questionsInPlay,
      choiceBeyondDesign,
      answersToSend,
    },
    githubWritesDelegated: () => settingsRepository.get().mcpGithubWrites,
    closeAndCancelWorkItem: apiUseCases.closeAndCancelWorkItem,
    closeAndRetryWorkItem: apiUseCases.closeAndRetryWorkItem,
    requestReviewPost: apiUseCases.requestReviewPost,
    listLeftoverIssues: apiUseCases.listLeftoverIssues,
    decideLeftoverIssue: apiUseCases.decideLeftoverIssue,
    workflowApprovalDelegated: () =>
      settingsRepository.get().mcpWorkflowApproval,
    // CI のファイルの変更を、ファイルの全体の差分で読む。並べるファイルは、画面の一覧と同じである。
    readWorkflowChanges: createReadWorkflowChanges({
      list: apiUseCases.listCiFiles,
      runs: runRepository,
      git,
    }),
    approvePush: apiUseCases.approvePush,
    // 呼び直された状態の操作は、MCP の入口だけ、成功にする。画面と CLI は、断る。
    isAlreadyDone: createIsMcpActionDone({
      workItems: repository,
      runs: runRepository,
      inputRequests: inputRequestRepository,
      closures: issueClosureStore,
      leftovers: issueLeftoverStore,
    }),
  },
  {
    authorize,
    liftIdleTimeout: (request) => bodyLimit.liftIdleTimeout(server, request),
    version: reportedVersion,
    logError: errorLogOf("mcp").logError,
  },
);
// 実行の中のエージェントが、作業するリポジトリの GitHub を読む入口。読む道具だけを持つ。
// 読むのは、利用者の gh のログインである。エージェントには、ログインを渡さない。
const agentMcp = createAgentMcp(
  {
    github: createReadAgentGithub({
      sessions: agentGithubSessions,
      snapshots: githubReviewPullRequests,
      reader: githubReader,
      // レビューする PR の差分は、準備で決めた範囲から、手元の複製で作る。GitHub に届かない間も読めるため。
      reviews: pullRequestReviewStore,
      git,
      log: logLine,
      onFailure: errorLogOf("agent_github").countError,
    }),
    nextNonce: () => uuidV7IdGenerator.generate(),
  },
  {
    liftIdleTimeout: (request) => bodyLimit.liftIdleTimeout(server, request),
    version: reportedVersion,
    logError: errorLogOf("agent_mcp").logError,
  },
);
// アシスタントのエージェントが、文書とタスクを読む入口。読む道具だけを持つ。
const assistantMcp = createAssistantMcp(
  createUseAssistantTools({
    sessions: assistantSessions,
    library: documentLibrary,
    workItems: assistantWorkItems,
    nextNonce: () => uuidV7IdGenerator.generate(),
  }),
  { version: reportedVersion, logError: errorLogOf("assistant_mcp").logError },
);
// 実行の中のエージェントが、モデルを呼んだ記録(OpenTelemetry のログ)を送る入口。入口は受けるだけで、読み出しは持たない。
// 記録は、読むための内訳である。実行の費用と予算と起動を止める判断は、これで決めない。
const agentTelemetry = createAgentTelemetry(
  createRecordAgentTelemetry({
    sessions: agentTelemetrySessions,
    calls: agentApiCalls,
    clock: systemClock,
  }),
  errorLogOf("agent_telemetry").logError,
);

// ポートは、1つの DB を1つのサーバーだけが使うことの、守りにしない。守りは DB の鍵である(`takeDatabaseLockOrExit`)。
// `reusePort: false` を明示して、ポートが使用中なら、後の方が EADDRINUSE で止まるようにしている。
// Bun 1.5.0 は、`reusePort` を書かなければ共有しない(macOS で確かめた)。
// 既定には頼らない。Bun 1.4 では、`development: false` だけで、2つのプロセスが同じポートで待ち受けられた。
function serveOrExit() {
  try {
    return serve({
      // ループバックだけで待ち受ける。Bun の既定の 0.0.0.0 だと、LAN に公開されてしまう。
      hostname: "127.0.0.1",

      // 既定の 3000 に落とさない。使用中なら、黙って別のポートに逃げずに止める。
      port,

      // ポートの共有を許さない。理由は、この関数の前のコメントにある。
      reusePort: false,

      // 画像つきの要求に合わせる。画像を受けない入口は、下の `bodyLimit.limit` が、小さい上限に保つ。
      maxRequestBodySize: MAX_IMAGE_REQUEST_BODY_BYTES,

      routes: {
        // サービスワーカー、manifest、アイコン。`"/*"` より前に置く。
        ...createPwaRoutes(new URL("../client/pwa/", import.meta.url)),
        // 図を描く Web Worker。これも `"/*"` より前に置く。
        ...createDiagramRoutes(
          Bun.fileURLToPath(
            new URL("../client/diagram/worker.ts", import.meta.url),
          ),
          development,
          errorLogOf("diagram").logError,
        ),
        // MCP のクライアントが OAuth を始めようとする要求。SPA の HTML に流さない。
        "/.well-known/*": bodyLimit.limit(
          OAUTH_REFUSAL_ROUTES["/.well-known/*"],
        ),
        "/register": bodyLimit.limit(OAUTH_REFUSAL_ROUTES["/register"]),
        // 未知の API のパスも Hono が JSON を返す。SPA の HTML に流さない。
        "/api": bodyLimit.limit((request) => api.fetch(request)),
        "/api/*": bodyLimit.limit((request) => api.fetch(request)),
        // 完全に `/mcp` のときだけ。`/mcp/` から下は、これまでどおり SPA に流れる。
        // idleTimeout は、`createMcp` が、検査と本文の読み込みの後に外す。
        "/mcp": bodyLimit.limit((request) => mcp.fetch(request)),
        // エージェントが GitHub を読む入口。これも、完全に一致するパスだけで受ける。
        [AGENT_GITHUB_PATH]: bodyLimit.limit((request) =>
          agentMcp.fetch(request),
        ),
        // アシスタントのエージェントが、文書とタスクを読む入口。これも、完全に一致するパスだけで受ける。
        [ASSISTANT_MCP_PATH]: bodyLimit.limit((request) =>
          assistantMcp.fetch(request),
        ),
        // エージェントが、モデルを呼んだ記録を送る入口。これも、完全に一致するパスだけで受ける。
        [AGENT_TELEMETRY_PATH]: bodyLimit.limit((request) =>
          agentTelemetry.fetch(request),
        ),
        "/*": index,
      },

      // 入口が投げた例外。受けないと Bun が直接書き、日時が付かず、保存先の例外の文も出る。答えは、本番モードの Bun の既定と同じにする。
      // 開発モードでも置くので、Bun の組み込みの誤りのページは出ない。例外の中身は、サーバーのログで読む。
      error: (error) => {
        errorLogOf("route").logError("Unexpected error in a route:", error);
        return new Response("Something went wrong!", { status: 500 });
      },

      development: development && {
        hmr: true,
        console: true,
      },
    });
  } catch (error) {
    if (isAddressInUseError(error)) {
      console.error(
        `Port ${port} is already in use. Stop the process using it, or start with PORT=<free port>. If you do not know that process, make a new access key (see docs/reference/safety.md).`,
      );
      process.exit(1);
    }
    throw error;
  }
}

// デバイスの画面が使う API。Mac の画面の API とは、鍵も、出す操作も違う(`phone-api.ts`)。
const phoneApi = createPhoneApi(apiUseCases, {
  entry: () => phoneEntry.owner(),
  access: createPhoneAccess({
    clock: systemClock,
    hash: hashToken,
    phones: phoneStore,
  }),
  registration: phoneRegistration,
  remove: (id) => {
    apiUseCases.phones.remove(id);
  },
  push: phonePush,
  streams: phoneStreams,
  liftIdleTimeout: (request) => {
    if (phoneServer !== undefined)
      bodyLimit.liftIdleTimeout(phoneServer, request);
  },
  inFlight: inFlightWork,
  logError: errorLogOf("phone").logError,
});

let phoneServer: ReturnType<typeof servePhones> | undefined;

// デバイスは外の回線も通るので、応答を圧縮する。圧縮した画面のファイルは、入口を開き直しても使い回す。
const compressed = createAnswerCompressor();

// 載せるのは、画面のファイルと、デバイスの API だけである。MCP と、実行の中のエージェントの入口は載せない。
function servePhones(path: string) {
  const diagram = createDiagramRoutes(
    Bun.fileURLToPath(new URL("../client/diagram/worker.ts", import.meta.url)),
    false,
    errorLogOf("diagram").logError,
  );
  const answerApi = bodyLimit.limit(
    compressed((request) => phoneApi.fetch(request)),
  );
  return serve({
    unix: path,
    maxRequestBodySize: MAX_IMAGE_REQUEST_BODY_BYTES,
    routes: {
      ...createPwaRoutes(new URL("../client/pwa/", import.meta.url)),
      "/diagram-worker.js": compressed(diagram["/diagram-worker.js"]),
      "/api": answerApi,
      "/api/*": answerApi,
      // 画面のファイルは、Mac の画面のサーバーから取る。`index` のままだと、Bun が直接返すので、圧縮できないためである。
      // 開発モードの Mac の画面は、差し替えの仕組みを含むので、取らずに、ここで本番の形に作る。
      "/*": development
        ? index
        : compressed(
            createClientFiles((file, init) =>
              fetch(`http://127.0.0.1:${server.port}${file}`, init),
            ),
          ),
    },
    error: (error) => {
      errorLogOf("phone").logError("Unexpected error in a route:", error);
      return new Response("Something went wrong!", { status: 500 });
    },
    development: false,
  });
}

async function listenForPhones(): Promise<void> {
  const stopPrevious: unknown = Reflect.get(globalThis, PHONE_SERVER_SLOT);
  if (typeof stopPrevious === "function") {
    await Reflect.apply(stopPrevious, undefined, []);
  }
  const path = phoneSocket();
  await preparePhoneSocket(path);
  const opened = servePhones(path);
  sealPhoneSocket(path);
  phoneServer = opened;
  Reflect.set(globalThis, PHONE_SERVER_SLOT, () => opened.stop(true));
  if (!development) void buildClientAhead();
}

// 画面は、最初に開かれたときに、Bun が作る。更新のたびに、開いた人を約0.5秒待たせるので、先に開いて作らせておく。
// 作れなくても、次に開いたときに作り直すので、何もしない。
async function buildClientAhead(): Promise<void> {
  try {
    await (await fetch(`http://127.0.0.1:${server.port}/`)).bytes();
  } catch {}
}

const server = serveOrExit();
// 前に登録を始めていれば、入口を開き直す。開けなくても、Mac の画面は使える。
void phoneEntry.resume();
// `PORT=0` のポートは、待ち受けて初めて分かる。ここまで同期で進むので、鍵の前に要求は処理されない。
if (port === 0) prepareAccessKeyOrExit(server.port ?? port);
// `PORT=0` のときは、OS が選んだポートに、持ち主の情報を直す。
if (databaseLock !== undefined) {
  writeHolderOrWarn(databaseLock, holderOf(server.port ?? port), console.warn);
}

// サーバーの起動と終わりの記録。待ち受けの前に失敗した起動は、ここに来ないので、行を持たない。
const serverStartStore = createSqliteServerStartStore(db);
Reflect.set(globalThis, SERVER_END_SLOT, (signal: ServerStopSignal) => {
  const id: unknown = Reflect.get(globalThis, SERVER_START_SLOT);
  if (typeof id !== "number") return;
  try {
    serverStartStore.end(id, { at: systemClock.now(), by: signal });
  } catch (error) {
    // 書けなくても、後始末をして終わる。
    logError("Failed to record the end of the server:", error);
  }
});

// 子のプロセスは別のプロセスグループで動くので、端末の Ctrl-C は届かない。終わる前に、こちらから止める。
// 止める関数と、終わりを書く関数は、合図を受けた時点のものを置き場から読む。評価し直した後も、最新の見張りと保存先を使うため。
// 起動の行を足す前に置く。足した後に置くと、その間の合図で、終わりの記録を書かずに終わる。
// SIGHUP は、端末を閉じたときに届く。
if (Reflect.get(globalThis, SIGNALS_SLOT) !== true) {
  Reflect.set(globalThis, SIGNALS_SLOT, true);
  for (const signal of SERVER_STOP_SIGNALS) {
    process.once(signal, () => {
      // 後始末の途中で強制終了されても残るよう、最初に書く。
      const recordEnd: unknown = Reflect.get(globalThis, SERVER_END_SLOT);
      if (typeof recordEnd === "function") {
        Reflect.apply(recordEnd, undefined, [signal]);
      }
      // 持ち主の情報は、`process.exit` の後の `exit` の処理が消す。鍵そのものは、プロセスが終わるときに OS が外す。
      const stopRunner: unknown = Reflect.get(globalThis, RUNNER_SLOT);
      if (typeof stopRunner === "function") {
        Reflect.apply(stopRunner, undefined, []);
      }
      // 合図で終わったことを、シェルの慣例どおり 128 + 合図の番号で示す。
      process.exit(128 + constants.signals[signal]);
    });
  }
}

// 記録できなくても、起動は止めない。残った印と前の行は、次の起動が使う。
if (Reflect.get(globalThis, SERVER_START_SLOT) === undefined) {
  try {
    const recordServerStart = createRecordServerStart({
      starts: serverStartStore,
      // 印は、鍵と同じく、たどった先の DB の隣にある。`:memory:` の DB は、鍵も印も使わない。
      marks: createStopMarks(databaseLock?.databasePath, (error) => {
        logError("Failed to remove the marks of the last stop:", error);
      }),
      clock: systemClock,
      pid: process.pid,
    });
    Reflect.set(globalThis, SERVER_START_SLOT, recordServerStart());
  } catch (error) {
    logError("Failed to record the start of the server:", error);
  }
}

// 前の掃除の予定と見張りを先に止める。閉じた接続に、掃除と着手が走らないようにするため。
// 見張りを止めると、前の評価の実行の流れには止める合図が出る。流れは何も書かずに抜け、worktree を残す。
// 合図を出さないと、流れが閉じた接続への書き込みの失敗を実行の失敗とみなし、worktree を消してしまう。
// その実行は、下の createPauseInterruptedRuns で作った関数が、新しい接続で一時停止にする。
for (const slot of [PURGE_SLOT, RUNNER_SLOT]) {
  const stopPrevious: unknown = Reflect.get(globalThis, slot);
  if (typeof stopPrevious === "function") {
    Reflect.apply(stopPrevious, undefined, []);
  }
}

// ここまでで、ルートは新しい接続を使っている。前の接続は、もう使われない。
if (previous instanceof Database) {
  // close(true) で、ファイルを今すぐ手放す。無印の close() は、実行していない文があると接続を残す。
  // 閉じられなくても、評価し直したサーバーは落とさない。
  try {
    previous.close(true);
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    console.warn(`Failed to close the previous database connection: ${reason}`);
  }
}

const purgeDeletedWorkItems = createPurgeDeletedWorkItems({
  repository,
  clock: systemClock,
});
const purgeDeletedProducts = createPurgeDeletedProducts({
  repository: productRepository,
  clock: systemClock,
});
const purgeInternalErrors = () =>
  internalErrorStore.purgeBefore(failurePurgeThreshold(systemClock.now()));
const purgeServerStarts = () =>
  serverStartStore.purgeBefore(failurePurgeThreshold(systemClock.now()));
const purgeInternalErrorSurges = () =>
  internalErrorSurgeStore.purgeBefore(failurePurgeThreshold(systemClock.now()));
const cleanUpRuns = createCleanUpRuns({
  cleanups: runCleanupRepository,
  git,
  folders: runFolders,
  clock: systemClock,
  settings: settingsRepository,
  runs: runRepository,
  control,
  dirs,
  onError: errorLogOf("clean_up").logError,
});
// 見張りの1回に掛ける決まり。見張りは、ここで決めた口(`WatcherGate`)を通して作る。
// 見張りの回は、動いているものとして数える(`InFlightWork`)。例外は、新しい版の見張り(`WATCH_NOT_COUNTED`)と、口を通さない2つ(更新の見張りと、内部エラーの急増の見張り)である。
// 更新の準備の止めている間(`FactoryHold`)は、回を始めない。サーバー自身の発意で、GitHub に書いたり、子のプロセスを起こしたりするため。
// 頼み(`request`)で流す回と、実行が終わる回から流す回も、同じ口を通る。止めている間の頼みは、1つだけ覚え、解けた後に流す(`flushHeldRequests`)。
// 例外は、着手の見張り(`watchStart`)と、口を通さない2つ(更新の見張りと、内部エラーの急増の見張り)である。
// 着手の見張りは、着手の側が、止めている間は何も始めないと決め、止めていることを画面に記録するために、流れ続ける。
const WATCH_COUNTED: WatcherGate = { begin: () => inFlightWork.begin() };
// 新しい版の見張りだけは、動いているものとして数えない。読むだけで、遅いネットワークの間も、更新や再起動を待たせず、断らせないため。
// 子のプロセスも、作業として数えない(`background`)。止めている間(`FactoryHold`)は、ほかの見張りと同じく、始めない。
const WATCH_NOT_COUNTED: WatcherGate = { skip: () => factoryHold.active() };
const WATCH_UNLESS_HELD: WatcherGate = {
  ...WATCH_COUNTED,
  skip: () => factoryHold.active(),
};

// 間隔の回は、前の回が終わっていなければ飛ばす。遅い git で、同じ片付けを重ねないため。
const cleanUpWatcher = createRequestableWatcher(
  "clean up the runs",
  async () => {
    await gitTurn(async () => {
      if (stopped) return;
      const count = await cleanUpRuns();
      if (count > 0) console.log(`Cleaned up ${count} run(s)`);
    });
    // ホームは大きくなりうるので、着手を待たせないよう、錠の外で消す。
    if (!stopped) await runFolders.removeUnusedHomes();
  },
  errorLogOf("clean_up").logError,
  WATCH_UNLESS_HELD,
);

// 実行を閉じ込めた VM のうち、要らなくなったものを止めるか消す。VM を使わないサーバーでは、何もしない。
// 実行の終わりは、流れの外(中止、PR のマージなど)にもあるので、間隔でも流す。控えがなければ、`sbx` を呼ばずに終わる。
const tendSandboxes =
  sandboxes === undefined
    ? undefined
    : createTendSandboxes({
        ...sandboxes,
        runs: runRepository,
        workItems: repository,
        control,
        onError: errorLogOf("clean_up").logError,
      });
const sandboxesWatcher = createRequestableWatcher(
  "tend the sandboxes",
  async () => {
    if (!stopped) await tendSandboxes?.();
  },
  errorLogOf("clean_up").logError,
  WATCH_UNLESS_HELD,
);

// 失敗してもサーバーは止めない。次の回にまた試す。
function tryPurge(label: string, purgeExpired: () => number) {
  try {
    const count = purgeExpired();
    if (count > 0) console.log(`Purged ${count} ${label}(s)`);
  } catch (error) {
    errorLogOf("purge").logError(`Failed to purge ${label}s:`, error);
  }
}

// タスク、プロダクト、内部エラーの件数、サーバーの起動、内部エラーの急増は別々に試す。1つの失敗で、ほかを止めないため。
// 消した後に、片付けの予定を流す。完全に消したタスクの実行も、ここで片付ける。
function purge() {
  tryPurge("deleted work item", purgeDeletedWorkItems);
  tryPurge("deleted product", purgeDeletedProducts);
  tryPurge("old internal error count", purgeInternalErrors);
  tryPurge("old server start", purgeServerStarts);
  tryPurge("old internal error surge", purgeInternalErrorSurges);
  cleanUpWatcher.tick();
}

// 掃除の予定は、見張りの表(`runnerWatchers`)に入れない。止める範囲が違い、前の評価では `PURGE_SLOT` で別に止めるため。
const purgeWatchers = [{ run: purge, everyMs: PURGE_INTERVAL_MS }];
Reflect.set(
  globalThis,
  PURGE_SLOT,
  scheduleWatchers(purgeWatchers, intervalTimers),
);

// 止めている間に来た頼み(`issueIntakeSoon` など)を、止めが解けた後に流す。
// 止めを解くのは、止める操作をやめる呼び出し(`DELETE`)と、期限切れの2つがある。どちらにも、流す合図を送る口はない。
// 期限切れは、タイマーを持たない。そこで、止めている間も流れ続ける着手の見張り(`watchStart`)の回の終わりに、まとめて流す。
// やめる呼び出しは、着手の確かめを急がせる(`startSoon`)ので、同じ回が流れる。期限切れは、着手の間隔(15秒)の内に流れる。
// 覚えた頼みがなければ、何も起きない。止めている間は、見張りの側が飛ばすので、流れない。
function flushHeldRequests() {
  if (stopped) return;
  routePatternsWatcher.flush();
  briefInputWatcher.flush();
  issueIntakeWatcher.flush();
  pullRequestReviewWatcher.flush();
  scheduledChecksWatcher.flush();
  cleanUpWatcher.flush();
  sandboxesWatcher.flush();
}

// 流れがないのに進行中のまま残った実行(終わりを書けなかった実行)を、起こし直さずに一時停止にする。
// 着手の見張りは、実行が終わるたびにも流れるので、枠は、流れが終わった直後に空く。
const pauseLostRuns = createPauseLostRuns({
  runs: runRepository,
  workItems: repository,
  cleanups: runCleanupRepository,
  control,
  clock: systemClock,
  log: logLine,
  logError: errorLogOf("work_start").logError,
  countError: errorLogOf("work_start").countError,
});
const watchStart = createRequestableWatcher(
  "start the next work item",
  async () => {
    try {
      // 保存先だけを読み書きするので、git の順番を待たない。着手より先に流し、空けた枠を同じ回で使えるようにする。
      if (!stopped) pauseLostRuns();
      await gitTurn(async () => {
        if (stopped) return;
        try {
          const result = await startNextWorkItem();
          if ("started" in result) {
            console.log(`Started work item ${result.started}`);
          }
          // 始めたら、空いた枠をすぐ埋めるため、続けてもう1回確かめる(`startedSomething`)。
          if (startedSomething(result)) startSoon();
        } finally {
          // 実行の着手と再開は、すべてこの回を通り、実行が終わると `runSettled` がこの回を流す。
          // そのため、回の終わりに状態を読み直して合わせれば足りる。実行の側から、スリープの防止を直に操作しない。
          // 点検の始まりと終わりは、この回を通らないので、間隔ごとの次の回で拾う。
          // 回が投げたときも合わせる。投げた回の後も、進んでいる実行があれば防ぎ続けるため。
          reconcileKeepAwake();
        }
      });
    } finally {
      // 着手の確かめが投げても、覚えた頼みは流す。錠の外で流すので、git の順番を待たせない。
      flushHeldRequests();
    }
  },
  errorLogOf("work_start").logError,
  // 止めている間も流す。止めている間は、着手の側が何も始めない(`startNext`)。
  WATCH_COUNTED,
);
const watchPullRequests = createWatcher(
  "sync the pull requests",
  () => syncPullRequests(),
  errorLogOf("pull_request_sync").logError,
  WATCH_UNLESS_HELD,
);
// 前の回が終わっていなければ飛ばす。遅い gh で、同じ読み出しを重ねないため。
const watchComments = createWatcher(
  "receive the GitHub comments",
  () => (stopped ? Promise.resolve() : receiveGithubComments()),
  errorLogOf("github_comments").logError,
  WATCH_UNLESS_HELD,
);

// 間隔ごとの回(`tick`)は、前の回が終わっていなければ飛ばす。遅い gh で、同じ読み出しを重ねないため。
// すぐの頼み(`request`)は、前の回の直後に1回だけ流す(`issueIntakeSoon`)。
// 足すのは、1つの Issue に1回までにする。重なった回があっても、保存先の `addItem` が、同じ Issue からタスクを2つ作らない。
// 足した後に、閉じられた Issue のタスクの中止と、元の Issue の変化の確かめと、Issue へのコメントと、閉じる予定のある Issue を閉じることと、マージの後に残った Issue の確かめを、同じ見張りの中で、続けて流す。
// 段ごとに例外を受ける。ある段の失敗が、ほかの段を止めない(`createIntakeRound`)。
const issueIntakeWatcher = createRequestableWatcher(
  "add the GitHub Issues",
  createIntakeRound({
    steps: [
      githubIntakeStatus.track("issues", addGithubIssues),
      cancelClosedIssueItems,
      checkIssueChanges,
      postIssueNotices,
      closeIssues,
      checkLeftoverIssues,
    ],
    isStopped: () => stopped,
    onError: errorLogOf("issue_intake").errorLogger(
      "Error in a step of the Issue intake:",
    ),
  }),
  errorLogOf("issue_intake").logError,
  WATCH_UNLESS_HELD,
);

// パターンの判断の見張り。着手の見張りと同じ間隔で流し、頼みも受ける(`routePatternsSoon`)。
// 錠(`gitTurn`)は取らない。判断は git にも複製にも触れず、錠を持つ着手の確かめを、エージェントの待ちで止めないため。
// 登録の前の確かめとは、別の印で流す。止める合図は、見張りを止めるときに出す。動いているエージェントを止め、次のタスクに進まない。
const routePatternsAbort = new AbortController();
const routePatternsWatcher = createRequestableWatcher(
  "route the work item patterns",
  async () => {
    if (stopped) return;
    await routeWorkItemPatterns.round(routePatternsAbort.signal);
  },
  errorLogOf("pattern_routing").logError,
  WATCH_UNLESS_HELD,
);

// 入力待ちの要点の見張り。実行が終わるたびに頼みを受ける(`runSettled`)。間隔でも流すのは、利用の上限などで起こせなかった止まりを拾うため。
// 止める合図は、見張りを止めるときに出す。
const briefInputAbort = new AbortController();
const briefInputWatcher = createRequestableWatcher(
  "brief the input requests",
  async () => {
    if (stopped) return;
    await briefInputRequests(briefInputAbort.signal);
  },
  errorLogOf("input_brief").logError,
  WATCH_UNLESS_HELD,
);

// タスクの説明の要点の見張り。着手の見張りと同じ間隔で流す。タスクを足す口も説明を直す口も多いので、口ごとには頼まず、間隔で拾う。
// 止める合図は、見張りを止めるときに出す。
const itemOverviewsAbort = new AbortController();
const watchItemOverviews = createWatcher(
  "draw the work item overviews",
  async () => {
    if (stopped) return;
    await drawItemOverviews(itemOverviewsAbort.signal);
  },
  errorLogOf("item_overview").logError,
  WATCH_UNLESS_HELD,
);

// 確認を待つ設計の要点の見張り。要点は、ふつうは門で止まる前にまとめてあるので、まとめられなかった設計だけを、間隔で拾う。
// 止める合図は、見張りを止めるときに出す。
const designOverviewsAbort = new AbortController();
const watchDesignOverviews = createWatcher(
  "summarize the designs that wait for a person",
  async () => {
    if (stopped) return;
    await drawDesignOverviews(designOverviewsAbort.signal);
  },
  errorLogOf("design_overview").logError,
  WATCH_UNLESS_HELD,
);

// CI の失敗の見張り。PR の取り込みと同じ間隔で流す。取り込みとは別の見張りにする。エージェントの待ちで、ほかの PR の取り込みを止めないため。
// 止める合図は、見張りを止めるときに出す。動いているエージェントを止め、次の失敗に進まない。
const failedCiAbort = new AbortController();
const watchFailedCi = createWatcher(
  "look into the failed CI",
  () =>
    stopped ? Promise.resolve() : repairFailedCi.round(failedCiAbort.signal),
  errorLogOf("ci_repair").logError,
  WATCH_UNLESS_HELD,
);

// PR のレビューの見張り。Issue の見張りと同じ作りで、別の見張りにする。Issue の読み出しが遅くても、PR を待たせないため。
// 足すのは、1つの PR に1回までにする。重なった回があっても、保存先の `addItem` が、同じ PR からタスクを2つ作らない。
// 先に、閉じられた PR のタスクの中止と、結果が出たタスクの完了を流し、その後で足す。閉じられた PR のタスクが、足せる数の上限を塞がないため。
// その後で、終わったレビューの結果を、GitHub に書く。「レビューの投稿」が切れている間は、PR には何も書かない。
// 続けて、ファクトリーが作った PR のレビューの指摘を、元のタスクの修正に渡す。記録だけから決め、GitHub には、何も書かない。再レビューを始める前に流す。始めると、タスクが確認待ちを離れるため。
// 次に、渡した指摘を直す修正の実行が push していれば、タスクをもう一度レビューにする。GitHub には、何も書かない。
// 最後に、書いたレビューの指摘への返信を読み、返信があれば、タスクをもう一度レビューにする。GitHub に書くのは、数えた返信への目のリアクションだけである。
const pullRequestReviewWatcher = createRequestableWatcher(
  "add the GitHub pull requests as review items",
  createIntakeRound({
    steps: [
      cancelClosedPullRequestItems,
      finishClosedPullRequestItems,
      githubIntakeStatus.track("pullRequests", addGithubPullRequests),
      postPullRequestReviews,
      handOffReviewFindings,
      startFixRereviews,
      startPullRequestRereviews,
    ],
    isStopped: () => stopped,
    onError: errorLogOf("pull_request_review").errorLogger(
      "Error in a step of the pull request review intake:",
    ),
  }),
  errorLogOf("pull_request_review").logError,
  WATCH_UNLESS_HELD,
);

// マージのコミットの CI を待つタスクを見張り、CI が決まれば完了にする。マージのコミットのチェックの状態を、GitHub から読む。GitHub には何も書かない。
// 例外は回の中で受けるので、見張りは、前の回が終わっていなければ飛ばすだけにする。
const watchMergedPullRequests = createWatcher(
  "watch the merged pull requests",
  createWatchMergedPullRequests({
    store: postMergeWatchStore,
    products: productRepository,
    github: githubMergeChecks,
    clock: systemClock,
    isStopped: () => stopped,
    log: logLine,
    onError: errorLogOf("post_merge").errorLogger(
      "Error in the post-merge watch:",
    ),
  }),
  errorLogOf("post_merge").logError,
  WATCH_UNLESS_HELD,
);

// 繰り返している失敗に、再発防止を、保留のタスクとして足す。記録だけを読み、GitHub には何も書かず、エージェントは起こさない。
// 自動進行の入切は見ない。足すのは保留のタスクで、何も始めないため。
// 例外は回の中で受けるので、見張りは、前の回が終わっていなければ飛ばすだけにする。
const watchImprovementProposals = createWatcher(
  "propose the improvements",
  createAddImprovementProposal({
    failures: repeatedFailureSource,
    products: productRepository,
    settings: settingsRepository,
    proposals: createSqliteImprovementProposalStore(db),
    clock: systemClock,
    idGenerator: uuidV7IdGenerator,
    dateOf: (ms) => new Date(ms),
    isStopped: () => stopped,
    log: logLine,
    onError: errorLogOf("improvement_proposal").errorNameLogger(
      "Error in the improvement proposal:",
    ),
  }),
  errorLogOf("improvement_proposal").logError,
  WATCH_UNLESS_HELD,
);

// マージされた、ファクトリー自身の PR を1件選び、見直す調査のタスクとして足す。設定の「マージした PR の監査」が入っているときだけ動く。
// 記録だけを読み、GitHub には何も書かず、この回ではエージェントを起こさない。足したタスクの着手は、ふつうの調査と同じに、着手の確かめが決める。
// 例外は回の中で受けるので、見張りは、前の回が終わっていなければ飛ばすだけにする。
const watchMergedAudit = createWatcher(
  "audit the merged pull requests",
  createAddMergedAudit({
    settings: settingsRepository,
    workItems: repository,
    products: productRepository,
    audits: mergedAuditStore,
    clock: systemClock,
    idGenerator: uuidV7IdGenerator,
    isStopped: () => stopped,
    log: logLine,
    onError: errorLogOf("merged_audit").errorNameLogger(
      "Error in the merged pull request audit:",
    ),
    countError: errorLogOf("merged_audit").countError,
  }),
  errorLogOf("merged_audit").logError,
  WATCH_UNLESS_HELD,
);

// 初めて動いたモデルごとに、指示を見直すタスクを、保留で足す。記録だけを読み、GitHub には何も書かず、エージェントは起こさない。
// 行き先は、設定の「提案のタスクの行き先」である。使えない間は、何も記録しない。
// 自動進行の入切は見ない。足すのは保留のタスクで、何も始めないため。
// 例外は回の中で受けるので、見張りは、前の回が終わっていなければ飛ばすだけにする。
const watchModelReview = createWatcher(
  "ask to review the instructions for a new model",
  createAddModelReview({
    settings: settingsRepository,
    products: productRepository,
    reviews: createSqliteModelReviewStore(db),
    clock: systemClock,
    idGenerator: uuidV7IdGenerator,
    isStopped: () => stopped,
    log: logLine,
    onError: errorLogOf("model_review").errorNameLogger(
      "Error in the instruction review:",
    ),
  }),
  errorLogOf("model_review").logError,
  WATCH_UNLESS_HELD,
);

// 人が認めた点検を、決めた時刻に1つずつ流し、見つけた問題をタスクとして足す。エージェントは起こさず、GitHub には何も書かない。
// 自動進行の入切は見ない。流すことは、人が、点検ごとに決めているため。
// 流している間は、動いているものとして数える(`WATCH_COUNTED`)。止めている間は、回を始めず、回の途中でも次の点検を始めない。
// 錠(`gitTurn`)は、取り込みと、作業のフォルダを作って消す間だけ取る。コマンドを流す間は、着手を止めない。
// 止める合図は、見張りを止めるときに出す。その後は何も書かず、途中の回は、次の起動の回が片付ける。
const scheduledChecksAbort = new AbortController();
// gh が、手元のログインを読むのを待つ上限。GitHub には問い合わせない。
const GH_TOKEN_TIMEOUT_MS = 10_000;
const runScheduledChecks = createRunScheduledChecks({
  products: productRepository,
  rounds: scheduledCheckRounds,
  problems: scheduledCheckProblems,
  checkRepository,
  configs: repositoryConfigs,
  blocks,
  gitTurn,
  git,
  folders: runFolders,
  dirs,
  openConfinement,
  commands: createScheduledCommandRunner({
    env: agentEnv({
      ...agentDirs,
      disableGitHooks: false,
      readsMiseConfig: true,
    }),
    ghLogin: ghLoginEnv(process.env),
    lendGhLogin: createGhLoginLender({
      command: "gh",
      env: process.env,
      timeoutMs: GH_TOKEN_TIMEOUT_MS,
      dir: dirs.lentGhLogin,
      registry,
    }),
    confinement,
    registry,
  }),
  connectivity: createConnectivity({ hostname: "github.com", port: 443 }),
  leaks: leakScanner,
  sleepWatch: createSleepWatch({ clock: systemClock, timers: intervalTimers }),
  hold: factoryHold,
  calendar: systemCalendar,
  clock: systemClock,
  ids: uuidV7IdGenerator,
  onItemAdded: issueItemsAdded,
  log: logLine,
  onError: errorLogOf("scheduled_check").errorNameLogger(
    "Error in a scheduled check:",
  ),
});
const scheduledChecksWatcher = createRequestableWatcher(
  "run the scheduled checks",
  () => runScheduledChecks(scheduledChecksAbort.signal),
  // 例外の文は、リポジトリが書いた文を含みうるので、名前だけを残す。
  (message, error) =>
    errorLogOf("scheduled_check").errorNameLogger(message)(error),
  WATCH_UNLESS_HELD,
);

// 点検のあるリポジトリの、既定のブランチの CI を見張り、点検と同じコマンドで落ちていれば、その点検を、時刻を待たずに流すよう頼む。GitHub には何も書かない。
// 自動進行の入切は、点検と同じく見ない。
// 例外は回の中で受けるので、見張りは、前の回が終わっていなければ飛ばすだけにする。
const watchDefaultBranchCi = createWatcher(
  "watch the CI of the default branches",
  createWatchDefaultBranchCi({
    rounds: scheduledCheckRounds,
    problems: scheduledCheckProblems,
    github: githubMergeChecks,
    clock: systemClock,
    isStopped: () => stopped,
    onRequested: scheduledChecksSoon,
    log: logLine,
    onError: errorLogOf("scheduled_check").errorNameLogger(
      "Error in the watch of the CI of the default branches:",
    ),
  }),
  errorLogOf("scheduled_check").logError,
  WATCH_UNLESS_HELD,
);

// 新しいリリースを確かめる。前の回が終わっていなければ飛ばす。GitHub には何も書かず、チェックアウトも動かさず、動いているものとして数えない。
// 失敗は見張りの中で受け、状態を「確認できない」にする(前に新しい版を見つけていれば保つ)。
const watchRelease = createWatcher(
  "check for a new release",
  releaseWatch.run,
  errorLogOf("release_check").logError,
  WATCH_NOT_COUNTED,
);

// 画面から始めた更新を見る。前の回が終わっていなければ飛ばす。
// 動いているものとして数えない。数えると、動いている作業が終わるのを待つ更新が、自分を待つ。
// 止めている間(`FactoryHold`)も飛ばさない。止めを延ばすのが、この見張りである。
const watchUpdate = createWatcher(
  "follow the update",
  updateRun.tick,
  errorLogOf("update").logError,
);

// 前の回が終わっていなければ飛ばす。遅い gh で、同じ投稿を重ねないため。
// 投稿は、1回までにする。重なった回があっても、保存先の `beginAll` が、1つの返信に1回しか権利を渡さない。
const watchReplies = createWatcher(
  "post the replies to GitHub",
  () => (stopped ? Promise.resolve() : postGithubReplies()),
  errorLogOf("github_replies").logError,
  WATCH_UNLESS_HELD,
);

// 起動ごとの呼び出しの集計の、残りを埋める。前の回が終わっていなければ飛ばす。
const watchCallTotals = createWatcher(
  "fill the call totals of the launches",
  createFillCallTotals({
    apiCalls: agentApiCalls,
    runLaunches: runLaunchRepository,
    control,
    logError: errorLogOf("run").logError,
    countError: errorLogOf("run").countError,
    yieldTurn: () => Bun.sleep(0),
    isStopped: () => stopped,
  }),
  errorLogOf("run").logError,
  WATCH_UNLESS_HELD,
);

// 内部エラーが急に増えたかを見る。知らせるのは、状態の読み出し(`getFactory`)である。
// 更新の準備の止めている間も流す。GitHub にも子のプロセスにも触れず、止めている間の急増も、知らせるため。
// 動いているものとして数えない。その場で終わり、止めても、次の回が決め直すため。
const checkInternalErrorSurge = createWatchInternalErrorSurge({
  errors: internalErrorStore,
  surges: internalErrorSurgeStore,
  clock: systemClock,
});
const watchInternalErrorSurge = createWatcher(
  "watch for a surge of internal errors",
  async () => checkInternalErrorSurge(),
  errorLogOf("internal_error_surge").logError,
);

// 新しい人の出番を、通知を入れたデバイスに送る。前の回が終わっていなければ飛ばす。
// 更新の準備の止めている間も流す。更新を待つ間に起きたことも、知らせるため。
// 動いているものとして数えない。途中で止まっても、次の起動が、知らせていない分から続ける。
const watchPhonePush = createWatcher(
  "send the notifications to the phones",
  () => (stopped ? Promise.resolve() : phonePush.deliver()),
  errorLogOf("phone").logError,
);

// 見張りを始める前に、前のプロセスや前の評価で途中になった実行を一時停止にする。
// 進行中のまま残すと、着手が「進行中の実行がある」とみなし、いつまでも始めないため。
createPauseInterruptedRuns({
  survivors: processLedger,
  runs: runRepository,
  workItems: repository,
  cleanups: runCleanupRepository,
  clock: systemClock,
})();
// 見張りの表。最初の1回、間隔のタイマー、止めることを、すべてこの表から決める。
// 見張りは、ここに足せば、起動で流れ、間隔で流れ、評価し直すときに止まる。表の外にタイマーを置かない。
// 更新の準備の止め(`FactoryHold`)の間に回を飛ばすかは、表では決めない。頼みで流す回も飛ばすため、見張りを作る口(`WATCH_UNLESS_HELD`)で決める。
// `cleanUpWatcher` は、自分のタイマーを持たない。掃除(`purge`)、実行が終わる回、残す日数を短くした操作から呼ぶため。
const runnerWatchers = [
  { run: watchStart.tick, everyMs: START_INTERVAL_MS },
  { run: routePatternsWatcher.tick, everyMs: START_INTERVAL_MS },
  { run: briefInputWatcher.tick, everyMs: START_INTERVAL_MS },
  { run: watchItemOverviews, everyMs: START_INTERVAL_MS },
  { run: watchDesignOverviews, everyMs: START_INTERVAL_MS },
  { run: watchPullRequests, everyMs: PULL_REQUEST_INTERVAL_MS },
  { run: watchFailedCi, everyMs: PULL_REQUEST_INTERVAL_MS },
  { run: watchComments, everyMs: COMMENT_INTAKE_INTERVAL_MS },
  { run: watchReplies, everyMs: REPLY_POST_INTERVAL_MS },
  { run: issueIntakeWatcher.tick, everyMs: ISSUE_INTAKE_INTERVAL_MS },
  {
    run: pullRequestReviewWatcher.tick,
    everyMs: PULL_REQUEST_REVIEW_INTERVAL_MS,
  },
  { run: watchMergedPullRequests, everyMs: POST_MERGE_INTERVAL_MS },
  { run: watchImprovementProposals, everyMs: IMPROVEMENT_PROPOSAL_INTERVAL_MS },
  { run: watchMergedAudit, everyMs: MERGED_AUDIT_INTERVAL_MS },
  { run: watchModelReview, everyMs: MODEL_REVIEW_INTERVAL_MS },
  { run: scheduledChecksWatcher.tick, everyMs: SCHEDULED_CHECK_INTERVAL_MS },
  { run: watchDefaultBranchCi, everyMs: DEFAULT_BRANCH_CI_INTERVAL_MS },
  { run: watchCallTotals, everyMs: CALL_TOTALS_INTERVAL_MS },
  { run: sandboxesWatcher.tick, everyMs: TEND_SANDBOXES_INTERVAL_MS },
  { run: watchInternalErrorSurge, everyMs: INTERNAL_ERROR_SURGE_INTERVAL_MS },
  { run: watchPhonePush, everyMs: PHONE_PUSH_INTERVAL_MS },
  { run: watchRelease, everyMs: RELEASE_WATCH_TICK_MS },
  { run: watchUpdate, everyMs: UPDATE_RUN_TICK_MS },
];
// 起動時の完全な削除と片付けは、一時停止の後に、ほかの見張りより先に流す。失敗にした実行の片付けの予定も、この回で片付けるため。
runWatchersOnce([...purgeWatchers, ...runnerWatchers]);
const stopRunnerTimers = scheduleWatchers(runnerWatchers, intervalTimers);
Reflect.set(globalThis, RUNNER_SLOT, () => {
  stopped = true;
  stopRunnerTimers();
  routePatternsAbort.abort();
  briefInputAbort.abort();
  itemOverviewsAbort.abort();
  designOverviewsAbort.abort();
  failedCiAbort.abort();
  scheduledChecksAbort.abort();
  control.stopAll();
  registry.stopAll();
});

console.log(`🚀 Server running at ${server.url}`);
