import { describe, expect, test } from "bun:test";

import { createGetFactory } from "@/server/application/get-factory";
import type { RateLimitInfo } from "@/server/application/ports/agent-runner";
import type { Run } from "@/server/application/ports/run-repository";
import { latestOf } from "@/server/application/preparation-rows.test-support";
import { MAX_FIXES } from "@/server/application/run-work-item-verify";
import { createStartBlocks } from "@/server/application/start-blocks";
import type { StartIdleReason } from "@/server/application/start-state";
import type { ConfigDraft } from "@/server/domain/config-draft";
import { DEFAULT_FACTORY_SETTINGS } from "@/server/domain/factory-settings";
import type { StoredRepository } from "@/server/domain/repository-identity";
import {
  newAttempt,
  type Preparation,
} from "@/server/domain/repository-preparation";
import type { WorkItem } from "@/server/domain/work-item";

const NOW = new Date("2026-12-03T09:00:00.000Z");
const EXPIRES_AT = new Date("2027-01-03T09:00:00.000Z");
const LATER = new Date("2026-12-03T10:00:00.000Z");

const USAGE: RateLimitInfo = {
  status: "allowed",
  resetsAt: null,
  fiveHourUtilization: 0.4,
  fiveHourResetsAt: NOW,
};

// 利用の上限に達した知らせ。解除は1時間後。
const REJECTED_USAGE: RateLimitInfo = {
  status: "rejected",
  resetsAt: LATER,
  fiveHourUtilization: 1,
  fiveHourResetsAt: LATER,
};

const RUNNING: Run = {
  id: "run-1",
  workItemId: "item-1",
  attempt: 1,
  repository: "acme/web",
  branch: "feature/afk-12",
  startedAt: NOW,
  startSha: null,
  phase: "preparing",
  fixCount: 0,
  result: "running",
  failureKind: null,
  failureDetail: null,
  failedCheck: null,
  finishedAt: null,
  activeMs: 0,
  costUsd: 0,
  sessionId: null,
  prNumber: null,
  prUrl: null,
  extensions: null,
  pauseReason: null,
  pausedAt: null,
  resumeAt: null,
  resumeRequestedAt: null,
  pausedMs: 0,
  defaultBranch: null,
  heldSha: null,
  heldAt: null,
  pushAllowedSha: null,
  pushAllowedAt: null,
  closeReason: null,
  humanCommitCount: null,
  setupDraft: null,
  setupVersion: 0,
  setupApproval: null,
  setupNotice: null,
  setupVerification: null,
};

// 利用の上限で一時停止した実行。解除は1時間後。
const LIMITED: Run = {
  ...RUNNING,
  id: "run-p",
  workItemId: "item-p",
  result: "paused",
  pauseReason: "usage_limit",
  pausedAt: NOW,
  resumeAt: LATER,
};

function workItem(id: string): WorkItem {
  return {
    id,
    source: "ui",
    number: 12,
    title: `Title of ${id}`,
    kind: "feature",
    description: "",
    productId: null,
    repository: null,
    status: "running",
    createdAt: NOW,
    updatedAt: NOW,
    position: 0,
    effectiveProductId: null,
  };
}

const WEB: StoredRepository = {
  id: "repository-web",
  productId: "product-a",
  fullName: "acme/web",
  githubId: null,
};
const API: StoredRepository = {
  id: "repository-api",
  productId: "product-a",
  fullName: "acme/api",
  githubId: null,
};

// リポジトリの準備の試み。既定は、人が頼んだ、まだ始めていない案作り。
function attemptOf(
  repository: StoredRepository,
  overrides: Partial<Preparation> = {},
): Preparation {
  return {
    ...newAttempt({
      id: `prep-${repository.id}`,
      repository,
      trigger: "human",
      baseSha: null,
      now: NOW,
    }),
    ...overrides,
  };
}

const LOGIN_TIMEOUT_MS = 5000;
const LOGIN_CACHE_MS = 30 * 1000;
const LOGIN_COMMAND = "CLAUDE_CONFIG_DIR=/data/login claude auth login";

type LoginAnswer = { loggedIn: boolean; expiresAt: Date | null } | undefined;

const LOGGED_IN: LoginAnswer = { loggedIn: true, expiresAt: EXPIRES_AT };
const LOGGED_OUT: LoginAnswer = { loggedIn: false, expiresAt: null };

type Options = {
  running?: Run;
  usage?: RateLimitInfo | null;
  idleReason?: StartIdleReason | null;
  inReview?: number;
  paused?: number;
  /** 一時停止の実行。作業項目も一時停止にある。 */
  pausedRuns?: readonly Run[];
  /** 項目がないか、消えているとき。 */
  noItem?: boolean;
  /** 実行か案作りの流れが動いているとき。 */
  active?: boolean;
  /** 登録したリポジトリ。既定は acme/web だけ。 */
  registered?: readonly StoredRepository[];
  /** 直近に終わった実行。新しい順。 */
  finished?: readonly Run[];
  /** リポジトリの準備の試み。 */
  preparations?: readonly Preparation[];
  /** 設定のファイルの確かめの記憶に、まだ読んだ結果がないリポジトリ。省くと、すべて読んである。 */
  unreadConfigs?: readonly string[];
  /** リポジトリの行の登録した時刻。鍵は行の ID。省いた行は、サーバーを起こした時刻より前に登録したものとする。 */
  registeredAt?: Readonly<Record<string, Date>>;
};

function setUp(options: Options = {}) {
  const loginTimeouts: (number | undefined)[] = [];
  // 次のログインの読み出しが返す答え。`hold` にすると、`release` を呼ぶまで返さない。`reject` にすると、答えずに投げる。
  const login: {
    answer: LoginAnswer;
    hold: boolean;
    reject: boolean;
    release: () => void;
  } = {
    answer: LOGGED_IN,
    hold: false,
    reject: false,
    release: () => undefined,
  };
  const clock = { now: NOW };
  const reads = { rows: 0, latest: 0, readAll: false };
  const usage = options.usage === undefined ? USAGE : options.usage;
  const blocks = createStartBlocks();
  blocks.set("item-2", {
    reason: "missing_config",
    repository: "acme/web",
  });
  const getFactory = createGetFactory({
    settings: { get: () => DEFAULT_FACTORY_SETTINGS },
    status: {
      login: async (timeoutMs) => {
        loginTimeouts.push(timeoutMs);
        if (login.reject) throw new Error("login read failed");
        const answer = login.answer;
        if (login.hold) {
          await new Promise<void>((resolve) => {
            login.release = resolve;
          });
        }
        return answer;
      },
      loginCommand: () => LOGIN_COMMAND,
      lastRateLimit: () =>
        usage === null ? null : { info: usage, recordedAt: NOW },
    },
    runs: {
      findRunning: () => options.running,
      listPaused: () => [...(options.pausedRuns ?? [])],
    },
    finishedRuns: { recent: () => options.finished ?? [] },
    workItems: {
      findById: (id) =>
        options.noItem === true
          ? undefined
          : {
              ...workItem(id),
              status: options.pausedRuns?.some((run) => run.workItemId === id)
                ? "paused"
                : "running",
            },
      countByStatus: (status) =>
        status === "in_review"
          ? (options.inReview ?? 0)
          : status === "paused"
            ? (options.paused ?? 0)
            : 0,
    },
    products: {
      list: () => [{ id: "product-a", name: "Name", repositories: [] }],
      listRepositoryRegistrations: () =>
        new Map(Object.entries(options.registeredAt ?? {})),
      listRegisteredRepositories: () => {
        reads.rows += 1;
        return options.registered ?? [WEB];
      },
    },
    preparations: {
      latest: (repository) => {
        reads.latest += 1;
        return latestOf(options.preparations ?? [], repository);
      },
    },
    configs: {
      last: (repository) =>
        !reads.readAll && options.unreadConfigs?.includes(repository) === true
          ? undefined
          : { sha: "a".repeat(40), read: { kind: "missing" } },
    },
    control: { hasActive: () => options.active ?? false },
    blocks,
    state: { lastIdleReason: () => options.idleReason ?? null },
    clock: { now: () => clock.now },
    loginTimeoutMs: LOGIN_TIMEOUT_MS,
  });
  return { getFactory, loginTimeouts, clock, login, reads };
}

/** 答えを返した後の、後片付け(答えの記録)まで進める。 */
async function settle(): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, 0));
}

describe("createGetFactory", () => {
  test("returns the state of the factory", async () => {
    const { getFactory } = setUp({
      running: RUNNING,
      idleReason: "busy",
      inReview: 2,
    });

    expect(await getFactory()).toEqual({
      settings: DEFAULT_FACTORY_SETTINGS,
      login: {
        loggedIn: true,
        expiresAt: EXPIRES_AT,
        command: LOGIN_COMMAND,
      },
      usage: USAGE,
      running: true,
      preparing: null,
      idleReason: "busy",
      inReviewCount: 2,
      preparationsInReview: 0,
      pausedCount: 0,
      configsUnread: false,
      usageLimitEndsAtMs: null,
      fixLimit: MAX_FIXES,
      blocked: [{ workItemId: "item-2", reason: "missing_config" }],
      attention: [],
    });
  });

  test("lists what needs a person from the idle reason", async () => {
    const { getFactory } = setUp({ idleReason: "gh_missing" });

    expect((await getFactory()).attention).toEqual([
      { key: "idle:gh_missing", kind: "start_blocked", reason: "gh_missing" },
    ]);
  });

  test("lists a full review backlog with the number of items in review", async () => {
    const { getFactory } = setUp({ idleReason: "review_backlog", inReview: 3 });

    expect((await getFactory()).attention).toEqual([
      { key: "idle:review_backlog", kind: "review_backlog", inReviewCount: 3 },
    ]);
  });

  test("lists a config draft that awaits approval, with the product to open", async () => {
    const draft: ConfigDraft = {
      setup: [],
      checks: [{ name: "test", run: "bun test", source: null, reason: "t" }],
      prTemplate: null,
      protectedPaths: [],
      excluded: [],
      removedChecks: [],
      reviewPoints: [],
      claudeMd: null,
    };
    const awaiting: Preparation = {
      ...newAttempt({
        id: "prep-1",
        repository: { fullName: "acme/web", githubId: null },
        trigger: "auto",
        baseSha: "a".repeat(40),
        now: NOW,
      }),
      state: "awaiting_approval",
      version: 1,
      draft,
    };
    const { getFactory } = setUp({ preparations: [awaiting] });

    expect((await getFactory()).attention).toEqual([
      {
        key: "draft:prep-1:1",
        kind: "draft_awaiting_approval",
        repository: "acme/web",
        productId: "product-a",
      },
    ]);
  });

  test("lists a paused run that waits for a decision", async () => {
    const run: Run = {
      ...LIMITED,
      id: "run-ci",
      pauseReason: "ci_files_changed",
      resumeAt: null,
    };
    const { getFactory } = setUp({ pausedRuns: [run] });

    expect((await getFactory()).attention).toEqual([
      {
        key: "paused:run-ci",
        kind: "decision_needed",
        reason: "ci_files_changed",
        workItemId: "item-p",
        title: "Title of item-p",
        productId: null,
      },
    ]);
  });

  test("lists a failure that repeats", async () => {
    const failed: Run = {
      ...RUNNING,
      result: "failed",
      failureKind: "checks_failed",
      finishedAt: NOW,
    };
    const { getFactory } = setUp({
      finished: [
        { ...failed, id: "run-new" },
        { ...failed, id: "run-old" },
      ],
    });

    expect((await getFactory()).attention).toEqual([
      {
        key: "failures:run-new",
        kind: "repeated_failure",
        failureKind: "checks_failed",
        workItemId: "item-1",
        title: "Title of item-1",
      },
    ]);
  });

  test.each([
    ["drafting", { state: "drafting", baseSha: "a".repeat(40) }],
    ["verifying", { state: "verifying" }],
  ] as const)(
    "tells which preparation flow holds the slot (%s)",
    async (preparing, change) => {
      const { getFactory } = setUp({
        active: true,
        preparations: [attemptOf(WEB, change)],
      });

      expect((await getFactory()).preparing).toBe(preparing);
    },
  );

  test("tells that no preparation flow holds the slot while a run does", async () => {
    const { getFactory } = setUp({ running: RUNNING });

    expect((await getFactory()).preparing).toBeNull();
  });

  test("counts the preparations whose pull request waits for review", async () => {
    const { getFactory } = setUp({
      registered: [WEB, API],
      preparations: [
        attemptOf(WEB, { state: "in_review" }),
        attemptOf(API, { state: "in_review" }),
      ],
    });

    expect((await getFactory()).preparationsInReview).toBe(2);
  });

  test("reads the registered rows once and each repository's latest attempt once", async () => {
    const { getFactory, reads } = setUp({
      registered: [WEB, API],
      preparations: [attemptOf(WEB), attemptOf(API)],
    });

    await getFactory();

    expect([reads.rows, reads.latest]).toEqual([1, 2]);
  });

  describe("configsUnread", () => {
    const UNREAD = { registered: [WEB, API], unreadConfigs: [API.fullName] };

    test("is false when every registered config file has been read", async () => {
      const { getFactory } = setUp({ registered: [WEB, API] });

      expect((await getFactory()).configsUnread).toBe(false);
    });

    test("is true while a registered config file has not been read", async () => {
      const { getFactory } = setUp(UNREAD);

      expect((await getFactory()).configsUnread).toBe(true);
    });

    test("is false again once the read has been done", async () => {
      const { getFactory, reads } = setUp(UNREAD);
      reads.readAll = true;

      expect((await getFactory()).configsUnread).toBe(false);
    });

    test("stops after a while when the read cannot happen", async () => {
      const { getFactory, clock } = setUp(UNREAD);
      clock.now = new Date(NOW.getTime() + 60_000);

      expect((await getFactory()).configsUnread).toBe(false);
    });

    test("keeps waiting until the time has passed since the server started", async () => {
      const { getFactory, clock } = setUp(UNREAD);
      clock.now = new Date(NOW.getTime() + 59_999);

      expect((await getFactory()).configsUnread).toBe(true);
    });

    test("counts from the registration when the repository was registered after the start", async () => {
      const { getFactory, clock } = setUp({
        ...UNREAD,
        registeredAt: { [API.id]: new Date(NOW.getTime() + 30_000) },
      });
      clock.now = new Date(NOW.getTime() + 89_999);

      expect((await getFactory()).configsUnread).toBe(true);
    });

    test("stops a while after the registration too", async () => {
      const { getFactory, clock } = setUp({
        ...UNREAD,
        registeredAt: { [API.id]: new Date(NOW.getTime() + 30_000) },
      });
      clock.now = new Date(NOW.getTime() + 90_000);

      expect((await getFactory()).configsUnread).toBe(false);
    });

    test("counts from the start when the repository was registered before it", async () => {
      const { getFactory, clock } = setUp({
        ...UNREAD,
        registeredAt: { [API.id]: new Date(NOW.getTime() - 3_600_000) },
      });
      clock.now = new Date(NOW.getTime() + 60_000);

      expect((await getFactory()).configsUnread).toBe(false);
    });

    test("keeps no state between reads", async () => {
      const { getFactory, clock } = setUp(UNREAD);
      clock.now = new Date(NOW.getTime() + 59_999);
      await getFactory();
      clock.now = new Date(NOW.getTime() + 60_000);

      expect((await getFactory()).configsUnread).toBe(false);
    });
  });

  test("counts the paused items", async () => {
    const { getFactory } = setUp({ paused: 2 });

    expect((await getFactory()).pausedCount).toBe(2);
  });

  test.each([
    ["a rejected report", REJECTED_USAGE, LATER.getTime()],
    ["no limit", null, null],
  ] as const)(
    "returns the end of the usage limit (%s)",
    async (_case, usage, expected) => {
      const { getFactory } = setUp({ usage });

      expect((await getFactory()).usageLimitEndsAtMs).toBe(expected);
    },
  );

  test("returns the end of a usage-limit pause without a report", async () => {
    const { getFactory } = setUp({ usage: null, pausedRuns: [LIMITED] });

    expect((await getFactory()).usageLimitEndsAtMs).toBe(LATER.getTime());
  });

  test("tells nothing is running without a running run", async () => {
    const { getFactory } = setUp();

    expect((await getFactory()).running).toBe(false);
  });

  test("tells it is running while a flow is active without a running run", async () => {
    const { getFactory } = setUp({ active: true });

    expect((await getFactory()).running).toBe(true);
  });

  test("tells it is running while a draft requested by a human waits", async () => {
    const { getFactory } = setUp({ preparations: [attemptOf(WEB)] });

    expect((await getFactory()).running).toBe(true);
  });

  test("tells it is running while an approved verification waits", async () => {
    const { getFactory } = setUp({
      preparations: [attemptOf(WEB, { state: "verify_queued" })],
    });

    expect((await getFactory()).running).toBe(true);
  });

  test("tells nothing is running when the item is gone", async () => {
    const { getFactory } = setUp({ running: RUNNING, noItem: true });

    expect((await getFactory()).running).toBe(false);
  });

  test("returns no usage before a rate limit is recorded", async () => {
    const { getFactory } = setUp({ usage: null });

    expect((await getFactory()).usage).toBeNull();
  });

  test("returns no idle reason when the last check started", async () => {
    const { getFactory } = setUp({ idleReason: null });

    expect((await getFactory()).idleReason).toBeNull();
  });

  test("reads the login within the time limit for the answer", async () => {
    const { getFactory, loginTimeouts } = setUp();

    await getFactory();

    expect(loginTimeouts).toEqual([LOGIN_TIMEOUT_MS]);
  });

  test("reuses the login answer within the cache time", async () => {
    const { getFactory, loginTimeouts, clock } = setUp();
    await getFactory();
    clock.now = new Date(NOW.getTime() + LOGIN_CACHE_MS - 1);

    await getFactory();

    expect(loginTimeouts).toHaveLength(1);
  });

  test("reads the login again once the cache time has passed", async () => {
    const { getFactory, loginTimeouts, clock } = setUp();
    await getFactory();
    clock.now = new Date(NOW.getTime() + LOGIN_CACHE_MS);

    await getFactory();

    expect(loginTimeouts).toHaveLength(2);
  });

  test("reads the login once for calls that overlap", async () => {
    const { getFactory, loginTimeouts } = setUp();

    await Promise.all([getFactory(), getFactory()]);

    expect(loginTimeouts).toHaveLength(1);
  });

  test("answers with the last login while it reads the login again", async () => {
    const { getFactory, clock, login } = setUp();
    await getFactory();
    clock.now = new Date(NOW.getTime() + LOGIN_CACHE_MS);
    login.answer = LOGGED_OUT;
    login.hold = true;

    const factory = await getFactory();

    expect(factory.login.loggedIn).toBe(true);
  });

  test("answers with the new login once the read again finishes", async () => {
    const { getFactory, clock, login } = setUp();
    await getFactory();
    clock.now = new Date(NOW.getTime() + LOGIN_CACHE_MS);
    login.answer = LOGGED_OUT;
    await getFactory();
    await settle();

    const factory = await getFactory();

    expect(factory.login.loggedIn).toBe(false);
  });

  test("keeps the last login when a read again cannot read it", async () => {
    const { getFactory, clock, login } = setUp();
    await getFactory();
    clock.now = new Date(NOW.getTime() + LOGIN_CACHE_MS);
    login.answer = undefined;
    await getFactory();
    await settle();

    const factory = await getFactory();

    expect(factory.login.loggedIn).toBe(true);
  });

  test("keeps the last login when a read again rejects", async () => {
    const { getFactory, clock, login } = setUp();
    await getFactory();
    clock.now = new Date(NOW.getTime() + LOGIN_CACHE_MS);
    login.reject = true;
    await getFactory();
    await settle();

    const factory = await getFactory();

    expect(factory.login.loggedIn).toBe(true);
  });

  test("reads the login again after a read rejects", async () => {
    const { getFactory, clock, login, loginTimeouts } = setUp();
    await getFactory();
    clock.now = new Date(NOW.getTime() + LOGIN_CACHE_MS);
    login.reject = true;
    await getFactory();
    await settle();
    login.reject = false;
    clock.now = new Date(NOW.getTime() + 2 * LOGIN_CACHE_MS);

    await getFactory();

    expect(loginTimeouts).toHaveLength(3);
  });

  test("answers logged out when the first read rejects", async () => {
    const { getFactory, login } = setUp();
    login.reject = true;

    const factory = await getFactory();

    expect(factory.login.loggedIn).toBe(false);
  });

  test("answers logged out when the first read cannot read the login", async () => {
    const { getFactory, login } = setUp();
    login.answer = undefined;

    const factory = await getFactory();

    expect(factory.login.loggedIn).toBe(false);
  });

  test("waits for the read again when no login has been read yet", async () => {
    const { getFactory, clock, login } = setUp();
    login.answer = undefined;
    await getFactory();
    clock.now = new Date(NOW.getTime() + LOGIN_CACHE_MS);
    login.answer = LOGGED_IN;

    const factory = await getFactory();

    expect(factory.login.loggedIn).toBe(true);
  });
});
