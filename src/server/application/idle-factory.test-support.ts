import type { GetFactory } from "@/server/application/get-factory";
import { DEFAULT_FACTORY_SETTINGS } from "@/server/domain/factory-settings";

const NOT_READ = {
  enabled: false,
  reading: false,
  held: false,
  lastReadAt: null,
  failed: false,
  failures: [],
} as const;

/** 自動進行が切れていて、何も動いていない、ファクトリーの状態。 */
export const IDLE_FACTORY: Awaited<ReturnType<GetFactory>> = {
  settings: DEFAULT_FACTORY_SETTINGS,
  login: { loggedIn: true, expiresAt: null, command: "claude auth login" },
  codexLogin: null,
  usage: null,
  usageBlockingWindow: null,
  running: false,
  inFlight: false,
  holdUntilMs: null,
  idleReason: "auto_run_off",
  inReviewCount: 0,
  pausedCount: 0,
  awaitingInputCount: 0,
  gateReviewCount: 0,
  inputQueuedCount: 0,
  configsUnread: false,
  usageLimitEndsAtMs: null,
  fixLimit: 3,
  blocked: [],
  attention: [],
  checkablePullRequests: [],
  version: { tag: null, commit: null },
  update: { kind: "checking" },
  githubIntake: { issues: NOT_READ, pullRequests: NOT_READ },
  away: null,
  hasLastAway: false,
  scheduledChecks: "none",
};
