import { describe, expect, test } from "bun:test";

import type { BeforePushOutcome } from "@/server/application/check-before-push";
import type { RateLimitInfo } from "@/server/application/ports/agent-runner";
import type { DraftIssue } from "@/server/application/ports/config-draft-format";
import type { GitWorkspace } from "@/server/application/ports/git-workspace";
import type { LeakScanResult } from "@/server/application/ports/leak-scanner";
import type {
  Run,
  RunChanges,
} from "@/server/application/ports/run-repository";
import type { StatusChange } from "@/server/application/ports/work-item-repository";
import { createRunControl } from "@/server/application/run-control";
import type {
  ReadOnlyOutcome,
  ReadOnlyRequest,
} from "@/server/application/run-read-only";
import { createRunWorkItem } from "@/server/application/run-work-item";
import type { RunWorkItemDeps } from "@/server/application/run-work-item-context";
import {
  type AgentDraft,
  type ApprovedConfig,
  type ConfigDraft,
} from "@/server/domain/config-draft";
import { DEFAULT_FACTORY_SETTINGS } from "@/server/domain/factory-settings";
import type { CommitLeakFinding } from "@/server/domain/leak-findings";
import {
  preparationPrBody,
  preparationPrTitle,
} from "@/server/domain/preparation-pr";
import type { VerificationRecord } from "@/server/domain/preparation-verification";
import type { FailureKind } from "@/server/domain/run";
import { COMMIT_TRAILER } from "@/server/domain/run";
import type { SetupNotice } from "@/server/domain/setup-run";
import type { WorkItem, WorkItemKind } from "@/server/domain/work-item";

const NOW = new Date("2026-12-08T09:00:00.000Z");
const START = "a".repeat(40);
const HEAD = "b".repeat(40);
const FACTORY_COMMIT = "c".repeat(40);
const RUNS_DIR = "/data/runs";
const WORKTREE = "/data/runs/run-1/worktree";
const NONCE = "nonce-1";
const SCHEMA = '{"type":"object"}';
const CONFIG_PATH = ".afk-factory/config.json";

const RUN: Run = {
  id: "run-1",
  workItemId: "item-1",
  attempt: 1,
  repository: "acme/blog",
  branch: "chore/afk-12",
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

const ITEM: WorkItem = {
  id: "item-1",
  source: "cli",
  number: 12,
  title: "acme/blog の初期設定",
  kind: "setup",
  description: "## 目的\n\nbun を使う。npm は使わない。",
  productId: null,
  repository: "acme/blog",
  status: "running",
  createdAt: NOW,
  updatedAt: NOW,
  position: 1,
  effectiveProductId: null,
};

// エージェントが形に沿って返した案。
const AGENT_DRAFT: AgentDraft = {
  setup: [{ run: "bun install", source: null, reason: "lockfile" }],
  checks: [
    {
      name: "test",
      run: "bun test",
      source: { path: "package.json", key: "scripts.test" },
      reason: "unit tests",
    },
  ],
  prTemplate: null,
  protectedPaths: ["db/**"],
  excluded: [],
  reviewPoints: ["Is bun the package manager?"],
  claudeMd: null,
};

// 案に、足す `CLAUDE.md` がある。
const CLAUDE_MD = "# blog\n\n## Commands\n\n- `bun test`\n";

const DRAFT: ConfigDraft = {
  setup: [{ run: "bun install", source: null, reason: "lockfile" }],
  checks: [
    {
      name: "test",
      run: "bun test",
      source: { path: "package.json", key: "scripts.test" },
      reason: "unit tests",
    },
  ],
  prTemplate: null,
  protectedPaths: ["db/**"],
  excluded: [],
  removedChecks: [],
  reviewPoints: ["Is bun the package manager?"],
  claudeMd: CLAUDE_MD,
};

const APPROVED: ApprovedConfig = {
  setup: ["bun install --frozen-lockfile"],
  checks: [
    { name: "test", run: "bun test" },
    { name: "lint", run: "bun lint" },
  ],
  prTemplate: null,
  protectedPaths: ["db/**"],
};

// 案作りを終え、承認を待っていた実行。承認は版 2 に結ぶ。
const DRAFTED: Run = {
  ...RUN,
  startSha: START,
  defaultBranch: "trunk",
  phase: "drafting",
  setupDraft: DRAFT,
  setupVersion: 2,
};
const APPROVED_RUN: Run = {
  ...DRAFTED,
  setupApproval: { version: 2, config: APPROVED, claudeMd: false },
};

const VERIFICATION: VerificationRecord = {
  commands: [
    {
      phase: "setup",
      name: null,
      run: "bun install --frozen-lockfile",
      ok: true,
    },
    { phase: "checks", name: "test", run: "bun test", ok: true },
    { phase: "checks", name: "lint", run: "bun lint", ok: true },
  ],
  claudeMd: { kind: "none" },
};

type CommandResult = Awaited<ReturnType<RunWorkItemDeps["commands"]["run"]>>;
type TreeDiff = Awaited<ReturnType<GitWorkspace["treeDiff"]>>;
type CommitResult = Awaited<ReturnType<GitWorkspace["commitConfig"]>>;

const PASSED: CommandResult = { ok: true, output: "" };

function completed(
  overrides: Partial<Extract<ReadOnlyOutcome, { kind: "completed" }>> = {},
): ReadOnlyOutcome {
  return {
    kind: "completed",
    output: { draft: true },
    sessionId: "session-1",
    costUsd: 0.5,
    activeMs: 120_000,
    rateLimit: null,
    ...overrides,
  };
}

function readOnlyFailure(
  reason: Extract<ReadOnlyOutcome, { kind: "failed" }>["reason"],
): ReadOnlyOutcome {
  return {
    kind: "failed",
    reason,
    detail: `read-only run: ${reason}`,
    sessionId: "session-2",
    costUsd: 0.25,
    activeMs: 30_000,
    rateLimit: null,
  };
}

const RESETS_AT = new Date("2026-12-08T10:00:00.000Z");

type Options = {
  run?: Run;
  kind?: WorkItemKind;
  readOnly?: ReadOnlyOutcome;
  /** `parse` が返す結果。省くと、案が合う。 */
  parsed?: { ok: false; issues: readonly DraftIssue[] };
  /** 形に合ったときの、エージェントの案。 */
  agentDraft?: AgentDraft;
  /** 取り込んだ先頭と、着手のコミットの、追跡しているパス。 */
  paths?: readonly string[];
  headPaths?: readonly string[];
  sync?: Awaited<ReturnType<GitWorkspace["sync"]>>;
  files?: Readonly<Record<string, string>>;
  diff?: TreeDiff;
  worktreeCreated?: boolean;
  worktreeExists?: boolean;
  commandResults?: Readonly<Record<string, readonly CommandResult[]>>;
  commandMs?: number;
  changedPaths?: readonly (readonly string[])[];
  /** `CLAUDE.md` を書いた後に、git が無視するか。 */
  ignored?: boolean;
  commit?: CommitResult;
  fastForward?: boolean;
  removeFile?: boolean;
  branchHead?: string | undefined;
  commits?: readonly { sha: string; message: string }[];
  leakScan?: LeakScanResult<CommitLeakFinding>;
  beforePush?: BeforePushOutcome;
  settings?: Partial<typeof DEFAULT_FACTORY_SETTINGS>;
  stopDuring?:
    | "readOnly"
    | "sync"
    | "listPaths"
    | "command"
    | "commitConfig"
    | "hasWorktree";
  rateLimit?: RateLimitInfo;
};

// 偽の ports で、初期設定の実行の流れを組み立てる。呼び出しと書き込みを、起きた順に `calls` に残す。
function setUp(options: Options = {}) {
  const run = options.run ?? RUN;
  const updates: RunChanges[] = [];
  const statuses: [string, string][] = [];
  const changes: StatusChange[] = [];
  const calls: string[] = [];
  const requests: ReadOnlyRequest[] = [];
  const commands: { cwd: string; command: string; timeoutMs: number }[] = [];
  const written: { path: string; content: string }[] = [];
  const commits: {
    baseSha: string;
    content: string;
    message: string;
    claudeMd: string | undefined;
  }[] = [];
  const pushes: string[] = [];
  const created: { title: string; body: string; base: string }[] = [];
  const rateLimits: RateLimitInfo[] = [];
  const cleanups: string[] = [];
  let elapsedMs = 0;
  const control = createRunControl();
  const stopAt = (step: NonNullable<Options["stopDuring"]>) => {
    if (options.stopDuring === step) control.stop(RUN.id);
  };
  const results = new Map(
    Object.entries(options.commandResults ?? {}).map(([command, list]) => [
      command,
      [...list],
    ]),
  );
  const changedPaths = [...(options.changedPaths ?? [])];
  const startPaths = options.paths ?? ["package.json", "README.md"];
  const files = options.files ?? {};
  const lastCommits = options.commits ?? [
    {
      sha: FACTORY_COMMIT,
      message: `chore: add ${CONFIG_PATH}\n\n${COMMIT_TRAILER}`,
    },
  ];

  const deps: RunWorkItemDeps = {
    runs: {
      findById: (id) => (id === run.id ? run : undefined),
      update: (_id, change) => {
        updates.push(change);
        return true;
      },
    },
    workItems: {
      findById: (id) =>
        id === ITEM.id
          ? { ...ITEM, kind: options.kind ?? "setup", status: "running" }
          : undefined,
      setStatus: (_id, from, to, change) => {
        statuses.push([from, to]);
        changes.push(change);
        if (change.run !== undefined) updates.push(change.run);
        return from === "running";
      },
    },
    settings: {
      get: () => ({ ...DEFAULT_FACTORY_SETTINGS, ...options.settings }),
    },
    git: {
      sync: async () => {
        calls.push("sync");
        stopAt("sync");
        return options.sync ?? { ok: true, defaultBranch: "trunk", sha: HEAD };
      },
      branchTaken: async () => false,
      readFile: async (_fullName, sha, path) => {
        calls.push(`readFile ${sha === HEAD ? "head" : "start"} ${path}`);
        return files[path];
      },
      listFiles: async () => [],
      listPaths: async (_fullName, sha) => {
        calls.push(`listPaths ${sha === HEAD ? "head" : "start"}`);
        stopAt("listPaths");
        return sha === HEAD ? (options.headPaths ?? startPaths) : startPaths;
      },
      exportDirectory: async () => {},
      createWorktree: async (_fullName, path, branch, sha) => {
        calls.push(`createWorktree ${path} ${branch} ${sha}`);
        return options.worktreeCreated ?? true;
      },
      createDetachedWorktree: async () => true,
      headCommit: async () => START,
      hasWorktree: async () => {
        stopAt("hasWorktree");
        return options.worktreeExists ?? true;
      },
      removeWorktree: async (_fullName, path, branch) => {
        calls.push(`removeWorktree ${path} ${branch}`);
        cleanups.push(`remove ${path}`);
      },
      currentBranch: async () => RUN.branch,
      commitsSince: async () => lastCommits,
      pullRequestCommits: async () => ({ ok: true, commits: [] }),
      branchHead: async () =>
        "branchHead" in options ? options.branchHead : FACTORY_COMMIT,
      isClean: async () => true,
      changesSince: async () => [
        {
          status: "A",
          path: CONFIG_PATH,
          oldMode: "000000",
          newMode: "100644",
        },
      ],
      writePatch: async (_path, _sha, file) => {
        cleanups.push(`patch ${file}`);
      },
      treeDiff: async () => options.diff ?? [],
      listSymlinks: async () => [],
      readBlob: async () => ({ kind: "text", text: "" }),
      blobSizes: async () => new Map(),
      changedPaths: async () => {
        calls.push("changedPaths");
        return changedPaths.shift() ?? [CONFIG_PATH];
      },
      writeWorktreeFile: async (_path, relativePath, content) => {
        calls.push(`write ${relativePath}`);
        written.push({ path: relativePath, content });
        return true;
      },
      readWorktreeFile: async (_path, relativePath) =>
        written.findLast((file) => file.path === relativePath)?.content,
      removeWorktreeFile: async (_path, relativePath) => {
        calls.push(`removeFile ${relativePath}`);
        return options.removeFile ?? true;
      },
      isIgnored: async () => options.ignored ?? false,
      commitConfig: async (_fullName, baseSha, content, message, claudeMd) => {
        stopAt("commitConfig");
        calls.push("commitConfig");
        commits.push({ baseSha, content, message, claudeMd });
        return options.commit ?? { ok: true, sha: FACTORY_COMMIT };
      },
      fastForward: async (_path, sha) => {
        calls.push(`fastForward ${sha}`);
        return options.fastForward ?? true;
      },
    },
    commands: {
      run: async (cwd, command, timeoutMs) => {
        calls.push(`run ${command}`);
        stopAt("command");
        commands.push({ cwd, command, timeoutMs });
        elapsedMs += options.commandMs ?? 0;
        return results.get(command)?.shift() ?? PASSED;
      },
    },
    agent: {
      run: async () => {
        throw new Error("a setup run must not start an agent session");
      },
    },
    pullRequests: {
      push: async ({ sha }) => {
        calls.push("push");
        pushes.push(sha);
        return { ok: true, detail: "" };
      },
      create: async (input) => {
        calls.push("create");
        created.push(input);
        return {
          ok: true,
          number: 7,
          url: "https://github.com/acme/blog/pull/7",
          reused: false,
        };
      },
      findOpen: async () => {
        calls.push("findOpen");
        return undefined;
      },
      rewriteBody: async () => ({ ok: true, detail: "" }),
    },
    leaks: {
      scan: async () => options.leakScan ?? { kind: "clean" },
      scanText: async () => ({ kind: "clean" }),
    },
    checkBeforePush: async () =>
      options.beforePush ?? { kind: "clear", holdCiFiles: true },
    extensions: {
      write: async () => {
        throw new Error("a setup run must not write extensions");
      },
    },
    status: {
      recordRateLimit: (info) => {
        rateLimits.push(info);
      },
    },
    clock: { now: () => new Date(NOW.getTime() + elapsedMs) },
    cleanups: { schedule: () => {} },
    control,
    ids: { generate: () => NONCE },
    dirs: { runs: RUNS_DIR },
    readRepositoryStage: async () => {
      throw new Error("a setup run must not read the repository stage");
    },
    factoryStage: {
      stage: "factory",
      sha: null,
      instructions: [],
      skills: [],
      agents: [],
      mcpServers: {},
      allow: [],
      deny: [],
      reserved: [],
      skipped: [],
    },
    factoryPrTemplate: "factory template",
    parseRepoConfig: () => {
      throw new Error("a setup run must not read the config file");
    },
    prText: {
      jsonSchema: SCHEMA,
      parse: () => {
        throw new Error("a setup run must not ask an agent for PR text");
      },
    },
    runReadOnly: async (request) => {
      calls.push("runReadOnly");
      stopAt("readOnly");
      requests.push(request);
      return (
        options.readOnly ?? completed({ rateLimit: options.rateLimit ?? null })
      );
    },
    draftFormat: {
      jsonSchema: SCHEMA,
      parse: (value) => {
        if (options.parsed !== undefined && value !== undefined) {
          return options.parsed;
        }
        return { ok: true, draft: options.agentDraft ?? AGENT_DRAFT };
      },
    },
  };
  const runWorkItem = createRunWorkItem(deps);
  const latest = (): RunChanges =>
    updates.reduce<RunChanges>((all, change) => ({ ...all, ...change }), {});
  return {
    start: () => runWorkItem(RUN.id),
    updates,
    latest,
    statuses,
    changes,
    calls,
    requests,
    commands,
    written,
    commits,
    pushes,
    created,
    rateLimits,
    cleanups,
  };
}

// 流れが書いた最後の状態の移り変わり。
function lastChange(world: ReturnType<typeof setUp>): StatusChange | undefined {
  return world.changes.at(-1);
}

describe("a setup run before the draft", () => {
  test("prepares the worktree without reading the config or running setup commands", async () => {
    const world = setUp();

    await world.start();

    expect(world.calls.slice(0, 3)).toEqual([
      "sync",
      `createWorktree ${WORKTREE} chore/afk-12 ${HEAD}`,
      "runReadOnly",
    ]);
  });

  test("records the start commit and the target branch", async () => {
    const world = setUp();

    await world.start();

    expect(world.updates[0]).toEqual({ phase: "preparing" });
    expect(world.updates[1]).toEqual({
      startSha: HEAD,
      defaultBranch: "trunk",
    });
  });

  test("moves to the drafting phase", async () => {
    const world = setUp();

    await world.start();

    expect(world.updates).toContainEqual({ phase: "drafting" });
  });

  test("fails the run when the clone cannot be synced", async () => {
    const world = setUp({ sync: { ok: false, detail: "offline" } });

    await world.start();

    expect(lastChange(world)?.run).toMatchObject({
      failureKind: "setup_failed",
      failureDetail: "offline",
    });
  });
});

describe("drafting", () => {
  test("reads the repository at the start commit with the read-only run", async () => {
    const world = setUp();

    await world.start();

    expect(world.requests[0]).toMatchObject({
      repository: "acme/blog",
      baseSha: HEAD,
      jsonSchema: SCHEMA,
    });
  });

  test("passes the title of the work item to the draft as untrusted data", async () => {
    const world = setUp();

    await world.start();

    expect(world.requests[0]?.task).toContain(
      `<request-title-${NONCE}>\nacme/blog の初期設定\n</request-title-${NONCE}>`,
    );
  });

  test("passes the description of the work item to the draft as untrusted data", async () => {
    const world = setUp();

    await world.start();

    expect(world.requests[0]?.task).toContain(
      `<request-description-${NONCE}>\n## 目的\n\nbun を使う。npm は使わない。\n</request-description-${NONCE}>`,
    );
  });

  test("asks the agent to fix an answer of the wrong shape", async () => {
    const issues: readonly DraftIssue[] = [{ path: "checks", code: "invalid" }];
    const world = setUp({ parsed: { ok: false, issues } });

    await world.start();

    expect(world.requests[0]?.review?.({ draft: true })).toContain(
      "checks: invalid",
    );
  });

  test("does not ask for a fix when the answer fits the shape", async () => {
    const world = setUp();

    await world.start();

    expect(world.requests[0]?.review?.(undefined)).toBeNull();
  });

  test("adds the time, cost and session of the read-only run to the run", async () => {
    const world = setUp();

    await world.start();

    expect(world.updates).toContainEqual({
      costUsd: 0.5,
      activeMs: 120_000,
      sessionId: "session-1",
    });
  });

  test("adds to what the run already used", async () => {
    const world = setUp({
      run: { ...RUN, activeMs: 60_000, costUsd: 1, sessionId: "older" },
    });

    await world.start();

    expect(world.updates).toContainEqual({
      costUsd: 1.5,
      activeMs: 180_000,
      sessionId: "session-1",
    });
  });

  test("keeps the session when the read-only run did not report one", async () => {
    const world = setUp({
      run: { ...RUN, sessionId: "older" },
      readOnly: completed({ sessionId: "later" }),
    });

    await world.start();

    expect(world.latest().sessionId).toBe("later");
  });

  test("records the rate limit that the agent reported", async () => {
    const info: RateLimitInfo = {
      status: "allowed",
      resetsAt: null,
      fiveHourUtilization: 0.4,
      fiveHourResetsAt: null,
    };
    const world = setUp({ rateLimit: info });

    await world.start();

    expect(world.rateLimits).toEqual([info]);
  });

  test("pauses the run for the approval with the draft and the first version", async () => {
    const world = setUp();

    await world.start();

    expect(lastChange(world)).toMatchObject({
      actor: "factory",
      reason: "draft_approval",
      run: {
        result: "paused",
        pauseReason: "draft_approval",
        pausedAt: NOW,
        resumeAt: null,
        resumeRequestedAt: null,
        phase: "drafting",
        setupVersion: 1,
        setupApproval: null,
        setupNotice: null,
        setupDraft: {
          setup: [{ run: "bun install" }],
          checks: [{ name: "test", run: "bun test" }],
          reviewPoints: ["Is bun the package manager?"],
        },
      },
    });
  });

  test("finishes the draft the way the repository preparation does", async () => {
    const world = setUp({
      paths: ["README.md"],
    });

    await world.start();

    expect(lastChange(world)?.run?.setupDraft?.checks[0]?.source).toBeNull();
  });

  test("moves the work item from running to paused", async () => {
    const world = setUp();

    await world.start();

    expect(world.statuses).toEqual([["running", "paused"]]);
  });

  test.each<
    [
      string,
      Extract<ReadOnlyOutcome, { kind: "failed" }>["reason"],
      FailureKind,
    ]
  >([
    ["a time limit", "timed_out", "time_exceeded"],
    ["a budget limit", "budget_exceeded", "budget_exceeded"],
    ["an agent error", "agent_error", "agent_error"],
    ["an extension mismatch", "extension_mismatch", "extension_mismatch"],
    ["a worktree that was written to", "worktree_changed", "agent_error"],
    [
      "a worktree that could not be made",
      "worktree_unavailable",
      "setup_failed",
    ],
  ])(
    "fails the run with the matching kind for %s",
    async (_case, reason, kind) => {
      const world = setUp({ readOnly: readOnlyFailure(reason) });

      await world.start();

      expect(lastChange(world)?.run).toMatchObject({
        result: "failed",
        failureKind: kind,
        failureDetail: expect.stringContaining(reason),
      });
    },
  );

  test("still counts what a failed read-only run used", async () => {
    const world = setUp({ readOnly: readOnlyFailure("timed_out") });

    await world.start();

    expect(world.updates).toContainEqual({
      costUsd: 0.25,
      activeMs: 30_000,
      sessionId: "session-2",
    });
  });

  test("pauses the run when the usage limit was reached", async () => {
    const world = setUp({
      readOnly: {
        kind: "usage_limited",
        resetsAt: RESETS_AT,
        sessionId: null,
        costUsd: null,
        activeMs: 0,
        rateLimit: null,
      },
    });

    await world.start();

    expect(lastChange(world)?.run).toMatchObject({
      result: "paused",
      pauseReason: "usage_limit",
      resumeAt: RESETS_AT,
    });
  });

  test("does not add a cost that was not reported", async () => {
    const world = setUp({
      run: { ...RUN, costUsd: 1 },
      readOnly: {
        kind: "usage_limited",
        resetsAt: null,
        sessionId: null,
        costUsd: null,
        activeMs: 0,
        rateLimit: null,
      },
    });

    await world.start();

    expect(world.updates).toContainEqual({
      costUsd: 1,
      activeMs: 0,
      sessionId: null,
    });
  });

  test("fails the run with the places of a draft that does not fit the shape", async () => {
    const world = setUp({
      parsed: {
        ok: false,
        issues: [
          { path: "checks.0.run", code: "too_big" },
          { path: "", code: "invalid_type" },
        ],
      },
    });

    await world.start();

    expect(lastChange(world)?.run).toMatchObject({
      failureKind: "invalid_draft",
      failureDetail: "checks.0.run: too_big; (root): invalid_type",
    });
  });

  test("fails the run when the config file is already in the start commit", async () => {
    const world = setUp({ paths: [CONFIG_PATH, "package.json"] });

    await world.start();

    expect(lastChange(world)?.run).toMatchObject({
      failureKind: "config_exists",
    });
  });

  test("fails the run when no check is left in the draft", async () => {
    const world = setUp({ agentDraft: { ...AGENT_DRAFT, checks: [] } });

    await world.start();

    expect(lastChange(world)?.run).toMatchObject({
      failureKind: "no_checks",
      failureDetail: "no checks were left in the draft",
    });
  });

  test("shows the draft to a person when a check was only set aside for its shell symbols", async () => {
    const world = setUp({
      agentDraft: {
        ...AGENT_DRAFT,
        checks: [
          {
            name: "all",
            run: "bun lint && bun test",
            source: null,
            reason: "both",
          },
        ],
      },
    });

    await world.start();

    expect(lastChange(world)?.run?.setupDraft).toMatchObject({
      checks: [],
      excluded: [{ by: "factory", rule: "shell_symbols" }],
    });
  });

  test("writes nothing when the run is stopped while it lists the files", async () => {
    const world = setUp({ stopDuring: "listPaths" });

    await world.start();

    expect(world.statuses).toEqual([]);
  });

  test("fails the run when the read-only run was aborted without a stop signal", async () => {
    const world = setUp({
      readOnly: {
        kind: "aborted",
        sessionId: null,
        costUsd: null,
        activeMs: 0,
        rateLimit: null,
      },
    });

    await world.start();

    expect(lastChange(world)?.run).toMatchObject({
      failureKind: "agent_error",
      failureDetail: "the read-only run was aborted",
    });
  });

  test("writes nothing when the run is stopped while the agent reads", async () => {
    const world = setUp({ stopDuring: "readOnly" });

    await world.start();

    expect(world.statuses).toEqual([]);
  });

  test("does not draft when the run already used its time", async () => {
    const world = setUp({
      run: {
        ...RUN,
        activeMs: DEFAULT_FACTORY_SETTINGS.timeLimitMinutes * 60_000,
      },
    });

    await world.start();

    expect(world.calls).not.toContain("runReadOnly");
  });

  test("fails the run with the time limit when it already used its time", async () => {
    const world = setUp({
      run: {
        ...RUN,
        activeMs: DEFAULT_FACTORY_SETTINGS.timeLimitMinutes * 60_000,
      },
    });

    await world.start();

    expect(lastChange(world)?.run).toMatchObject({
      failureKind: "time_exceeded",
    });
  });

  test("does not draft when the run already used its budget", async () => {
    const world = setUp({
      run: { ...RUN, costUsd: DEFAULT_FACTORY_SETTINGS.budgetUsd },
    });

    await world.start();

    expect(lastChange(world)?.run).toMatchObject({
      failureKind: "budget_exceeded",
    });
  });
});

describe("a setup run that resumes before the approval", () => {
  test.each<[string, Run]>([
    ["no approval", DRAFTED],
    [
      "an approval of an earlier version",
      {
        ...DRAFTED,
        setupApproval: { version: 1, config: APPROVED, claudeMd: false },
      },
    ],
  ])("pauses again for the approval with %s", async (_case, run) => {
    const world = setUp({ run });

    await world.start();

    expect(lastChange(world)).toMatchObject({
      reason: "draft_approval",
      run: { result: "paused", pauseReason: "draft_approval" },
    });
  });

  test("does not bump the version when it only pauses again", async () => {
    const world = setUp({ run: DRAFTED });

    await world.start();

    expect(lastChange(world)?.run?.setupVersion).toBeUndefined();
  });

  test("runs nothing when it only pauses again", async () => {
    const world = setUp({ run: DRAFTED });

    await world.start();

    expect(world.calls).toEqual([]);
  });

  test("does not need the worktree to pause again", async () => {
    const world = setUp({ run: DRAFTED, worktreeExists: false });

    await world.start();

    expect(world.statuses).toEqual([["running", "paused"]]);
  });

  test("does not draft again when the draft is already there", async () => {
    const world = setUp({ run: DRAFTED });

    await world.start();

    expect(world.requests).toEqual([]);
  });

  test("takes the setup flow whatever phase the run was in", async () => {
    const world = setUp({ run: { ...DRAFTED, phase: "verifying" } });

    await world.start();

    expect(lastChange(world)?.run).toMatchObject({
      pauseReason: "draft_approval",
    });
  });
});

describe("verifying the approved config", () => {
  test("fetches the clone and checks the default branch before it prepares anything", async () => {
    const world = setUp({ run: APPROVED_RUN });

    await world.start();

    expect(world.calls.slice(0, 4)).toEqual([
      "sync",
      `readFile head ${CONFIG_PATH}`,
      "removeWorktree /data/runs/run-1/worktree chore/afk-12",
      `createWorktree ${WORKTREE} chore/afk-12 ${START}`,
    ]);
  });

  test("moves to the verifying phase", async () => {
    const world = setUp({ run: APPROVED_RUN });

    await world.start();

    expect(world.updates[0]).toEqual({ phase: "verifying" });
  });

  test("writes the approved config into the worktree", async () => {
    const world = setUp({ run: APPROVED_RUN });

    await world.start();

    expect(world.written[0]).toEqual({
      path: CONFIG_PATH,
      content: `${JSON.stringify(
        {
          setup: APPROVED.setup,
          checks: APPROVED.checks,
          prTemplate: null,
          protectedPaths: ["db/**"],
        },
        null,
        2,
      )}\n`,
    });
  });

  test("runs the approved setup and then the checks in the worktree", async () => {
    const world = setUp({ run: APPROVED_RUN });

    await world.start();

    expect(world.commands.map((command) => command.command)).toEqual([
      "bun install --frozen-lockfile",
      "bun test",
      "bun lint",
    ]);
  });

  test("runs the commands in the worktree under what is left of the time limit", async () => {
    const world = setUp({
      run: { ...APPROVED_RUN, activeMs: 10 * 60_000 },
      settings: { timeLimitMinutes: 30 },
    });

    await world.start();

    expect(world.commands[0]).toEqual({
      cwd: WORKTREE,
      command: "bun install --frozen-lockfile",
      timeoutMs: 20 * 60_000,
    });
  });

  test("counts the time of the commands on the run", async () => {
    const world = setUp({ run: APPROVED_RUN, commandMs: 1000 });

    await world.start();

    expect(world.updates).toContainEqual({ activeMs: 1000 });
  });

  test("fails the run when the time of the run is used up by a command", async () => {
    const world = setUp({
      run: APPROVED_RUN,
      settings: { timeLimitMinutes: 1 },
      commandMs: 60_000,
    });

    await world.start();

    expect(lastChange(world)?.run).toMatchObject({
      failureKind: "time_exceeded",
    });
  });

  test("creates the commit on the start commit with the approved config", async () => {
    const world = setUp({ run: APPROVED_RUN });

    await world.start();

    expect(world.commits).toEqual([
      {
        baseSha: START,
        content: world.written[0]?.content ?? "",
        message: `chore: add ${CONFIG_PATH}\n\n${COMMIT_TRAILER}`,
        claudeMd: undefined,
      },
    ]);
  });

  test("removes the written file before it moves the branch to the commit", async () => {
    const world = setUp({ run: APPROVED_RUN });

    await world.start();

    const order = [
      `removeFile ${CONFIG_PATH}`,
      "commitConfig",
      `fastForward ${FACTORY_COMMIT}`,
      "push",
    ];
    expect(world.calls.filter((call) => order.includes(call))).toEqual(order);
  });

  test("records the result of the commands for the pull request", async () => {
    const world = setUp({ run: APPROVED_RUN });

    await world.start();

    expect(world.updates).toContainEqual({
      setupVerification: VERIFICATION,
      setupNotice: null,
    });
  });

  test("clears the notice of an earlier return to the approval", async () => {
    const world = setUp({
      run: {
        ...APPROVED_RUN,
        setupNotice: {
          kind: "changed",
          paths: ["package.json"],
          truncated: false,
        },
      },
    });

    await world.start();

    expect(world.updates).toContainEqual(
      expect.objectContaining({ setupNotice: null }),
    );
  });

  test("goes through the ordinary publish stage and moves the work item to review", async () => {
    const world = setUp({ run: APPROVED_RUN });

    await world.start();

    expect(lastChange(world)).toMatchObject({
      reason: "pr_created",
      run: {
        result: "succeeded",
        prNumber: 7,
        prUrl: "https://github.com/acme/blog/pull/7",
      },
    });
  });

  test("pushes the commit that the factory made", async () => {
    const world = setUp({ run: APPROVED_RUN });

    await world.start();

    expect(world.pushes).toEqual([FACTORY_COMMIT]);
  });

  test("builds the title and the body of the pull request from the fixed builders", async () => {
    const world = setUp({ run: APPROVED_RUN });

    await world.start();

    expect(world.created[0]).toMatchObject({
      title: preparationPrTitle({ kind: "none" }),
      base: "trunk",
    });
  });

  test("starts the body of the pull request with the fixed body", async () => {
    const world = setUp({ run: APPROVED_RUN });

    await world.start();

    expect(world.created[0]?.body).toStartWith(
      preparationPrBody({
        draft: DRAFT,
        approval: APPROVED,
        verification: VERIFICATION,
      }),
    );
  });

  test("ends the body of the pull request with the factory record that flags the config", async () => {
    const world = setUp({ run: APPROVED_RUN });

    await world.start();

    expect(world.created[0]?.body).toContain(
      "<summary>ファクトリーの記録（人の確認が要る変更あり）</summary>",
    );
  });

  test("lists the approved checks in the factory record", async () => {
    const world = setUp({ run: APPROVED_RUN });

    await world.start();

    expect(world.created[0]?.body).toContain("- `lint`: 通った");
  });

  test("passes the same pre-push gate as an ordinary run", async () => {
    const world = setUp({ run: APPROVED_RUN, beforePush: { kind: "blocked" } });

    await world.start();

    expect(lastChange(world)).toMatchObject({
      reason: "ci_exposure",
      run: { result: "paused", pauseReason: "ci_exposure" },
    });
  });

  test("does not push when the scan finds a secret", async () => {
    const world = setUp({
      run: APPROVED_RUN,
      leakScan: { kind: "failed", detail: "gitleaks is missing" },
    });

    await world.start();

    expect(world.pushes).toEqual([]);
  });

  test("fails the run when the config file is on the fetched default branch", async () => {
    const world = setUp({
      run: APPROVED_RUN,
      files: { [CONFIG_PATH]: "{}" },
    });

    await world.start();

    expect(lastChange(world)?.run).toMatchObject({
      failureKind: "config_exists",
    });
  });

  test("fails the run when the clone cannot be fetched", async () => {
    const world = setUp({
      run: APPROVED_RUN,
      sync: { ok: false, detail: "offline" },
    });

    await world.start();

    expect(lastChange(world)?.run).toMatchObject({
      failureKind: "setup_failed",
      failureDetail: "offline",
    });
  });

  test("fails the run when the worktree cannot be made again", async () => {
    const world = setUp({ run: APPROVED_RUN, worktreeCreated: false });

    await world.start();

    expect(lastChange(world)?.run).toMatchObject({
      failureKind: "setup_failed",
    });
  });

  test("writes nothing when the run is stopped while it fetches", async () => {
    const world = setUp({ run: APPROVED_RUN, stopDuring: "sync" });

    await world.start();

    expect(world.statuses).toEqual([]);
  });

  test("makes the worktree again even when the folder is gone", async () => {
    const world = setUp({ run: APPROVED_RUN, worktreeExists: false });

    await world.start();

    expect(lastChange(world)).toMatchObject({ reason: "pr_created" });
  });

  test("removes the worktree it made when the run fails afterwards", async () => {
    const world = setUp({
      run: APPROVED_RUN,
      commit: { ok: false, reason: "git_failed" },
    });

    await world.start();

    // 1つ目は、検証が作り直す前の worktree を消した分である。
    expect(world.cleanups).toEqual([
      `remove ${WORKTREE}`,
      `patch ${RUNS_DIR}/run-1/changes.patch`,
      `remove ${WORKTREE}`,
    ]);
  });
});

describe("what sends the run back to the approval", () => {
  const CHANGED: TreeDiff = [
    {
      status: "M",
      path: "package.json",
      oldMode: "100644",
      newMode: "100644",
      oldOid: "1",
      newOid: "2",
      added: 1,
      deleted: 0,
    },
  ];

  test("pauses with a notice when a watched file changed on the default branch", async () => {
    const world = setUp({ run: APPROVED_RUN, diff: CHANGED });

    await world.start();

    expect(lastChange(world)?.run).toMatchObject({
      result: "paused",
      pauseReason: "draft_approval",
      phase: "drafting",
      setupVersion: 3,
      setupNotice: {
        kind: "changed",
        paths: ["package.json"],
        truncated: false,
      },
      setupVerification: null,
    });
  });

  test("runs no command when a watched file changed", async () => {
    const world = setUp({ run: APPROVED_RUN, diff: CHANGED });

    await world.start();

    expect(world.commands).toEqual([]);
  });

  test("watches the files that the commands cite as sources", async () => {
    const draft: ConfigDraft = {
      ...DRAFT,
      checks: [
        {
          name: "test",
          run: "bun test",
          source: { path: "scripts/ci.sh", key: null },
          reason: "r",
        },
      ],
    };
    const world = setUp({
      run: { ...APPROVED_RUN, setupDraft: draft },
      diff: CHANGED.map((entry) => ({ ...entry, path: "scripts/ci.sh" })),
    });

    await world.start();

    expect(lastChange(world)?.run?.setupNotice).toMatchObject({
      kind: "changed",
      paths: ["scripts/ci.sh"],
    });
  });

  test("keeps the earlier approval so that the dialog opens from it", async () => {
    const world = setUp({ run: APPROVED_RUN, diff: CHANGED });

    await world.start();

    expect(lastChange(world)?.run?.setupApproval).toBeUndefined();
  });

  test("pauses with the failed command and the tail of its output", async () => {
    const world = setUp({
      run: APPROVED_RUN,
      commandResults: { "bun test": [{ ok: false, output: "1 fail" }] },
    });

    await world.start();

    expect(lastChange(world)?.run).toMatchObject({
      result: "paused",
      pauseReason: "draft_approval",
      setupVersion: 3,
      setupNotice: {
        kind: "check_failed",
        phase: "checks",
        name: "test",
        run: "bun test",
        outputTail: "1 fail",
      },
    });
  });

  test("stops at the first command that failed", async () => {
    const world = setUp({
      run: APPROVED_RUN,
      commandResults: {
        "bun install --frozen-lockfile": [{ ok: false, output: "no" }],
      },
    });

    await world.start();

    expect(world.commands.map((command) => command.command)).toEqual([
      "bun install --frozen-lockfile",
    ]);
  });

  test("pauses with the leftover paths when the setup left a change behind", async () => {
    const world = setUp({
      run: APPROVED_RUN,
      changedPaths: [[CONFIG_PATH, "node_modules/.cache/x"]],
    });

    await world.start();

    expect(lastChange(world)?.run?.setupNotice).toEqual({
      kind: "leftover",
      phase: "setup",
      paths: ["node_modules/.cache/x"],
      truncated: false,
    } satisfies SetupNotice);
  });

  test("pauses with the leftover paths when the checks left a change behind", async () => {
    const world = setUp({
      run: APPROVED_RUN,
      changedPaths: [[CONFIG_PATH], [CONFIG_PATH, "dist/out.js"]],
    });

    await world.start();

    expect(lastChange(world)?.run?.setupNotice).toMatchObject({
      kind: "leftover",
      phase: "checks",
      paths: ["dist/out.js"],
    });
  });

  test("makes the next approval for a new version, not for the one that was shown", async () => {
    const world = setUp({
      run: {
        ...APPROVED_RUN,
        setupVersion: 5,
        setupApproval: { version: 5, config: APPROVED, claudeMd: false },
      },
      diff: CHANGED,
    });

    await world.start();

    expect(lastChange(world)?.run?.setupVersion).toBe(6);
  });
});

describe("CLAUDE.md in the commit", () => {
  const WITH_CLAUDE_MD: Run = {
    ...APPROVED_RUN,
    setupApproval: { version: 2, config: APPROVED, claudeMd: true },
  };

  test("adds the CLAUDE.md of the draft when the approval says so", async () => {
    const world = setUp({ run: WITH_CLAUDE_MD });

    await world.start();

    expect(world.commits[0]).toMatchObject({
      claudeMd: CLAUDE_MD,
      message: `chore: add ${CONFIG_PATH} and CLAUDE.md\n\n${COMMIT_TRAILER}`,
    });
  });

  test("writes the CLAUDE.md into the worktree before the commands run", async () => {
    const world = setUp({ run: WITH_CLAUDE_MD });

    await world.start();

    expect(world.written.map((file) => file.path)).toEqual([
      CONFIG_PATH,
      "CLAUDE.md",
    ]);
  });

  test("removes both written files before the commit", async () => {
    const world = setUp({ run: WITH_CLAUDE_MD });

    await world.start();

    expect(world.calls).toContain("removeFile CLAUDE.md");
  });

  test("names the CLAUDE.md in the title of the pull request", async () => {
    const world = setUp({ run: WITH_CLAUDE_MD });

    await world.start();

    expect(world.created[0]?.title).toBe(preparationPrTitle({ kind: "added" }));
  });

  test.each([
    ["the start commit", { paths: ["AGENTS.md"] }],
    ["the fetched default branch", { headPaths: ["AGENTS.md"] }],
  ])(
    "does not add it when a person wrote an instruction file on %s",
    async (_case, paths) => {
      const world = setUp({ run: WITH_CLAUDE_MD, ...paths });

      await world.start();

      expect(world.commits[0]?.claudeMd).toBeUndefined();
    },
  );

  test("does not add it when git ignores it", async () => {
    const world = setUp({ run: WITH_CLAUDE_MD, ignored: true });

    await world.start();

    expect(world.commits[0]?.claudeMd).toBeUndefined();
  });

  test("drops it when the checks fail with it and pass without it", async () => {
    const world = setUp({
      run: WITH_CLAUDE_MD,
      commandResults: { "bun test": [{ ok: false, output: "lint" }, PASSED] },
    });

    await world.start();

    expect(world.commits[0]?.claudeMd).toBeUndefined();
  });

  test("does not add it when the draft has none", async () => {
    const world = setUp({
      run: {
        ...WITH_CLAUDE_MD,
        setupDraft: { ...DRAFT, claudeMd: null },
        setupApproval: { version: 2, config: APPROVED, claudeMd: false },
      },
    });

    await world.start();

    expect(world.commits[0]?.claudeMd).toBeUndefined();
  });
});

describe("the commit of the factory", () => {
  test("fails the run when the commit cannot be made", async () => {
    const world = setUp({
      run: APPROVED_RUN,
      commit: { ok: false, reason: "unexpected_tree" },
    });

    await world.start();

    expect(lastChange(world)?.run).toMatchObject({
      failureKind: "publish_failed",
      failureDetail: expect.stringContaining("unexpected_tree"),
    });
  });

  test("fails the run when the branch cannot be moved to the commit", async () => {
    const world = setUp({ run: APPROVED_RUN, fastForward: false });

    await world.start();

    expect(lastChange(world)?.run).toMatchObject({
      failureKind: "publish_failed",
      failureDetail: expect.stringContaining(FACTORY_COMMIT),
    });
  });

  test("fails the run when a written file cannot be removed", async () => {
    const world = setUp({ run: APPROVED_RUN, removeFile: false });

    await world.start();

    expect(lastChange(world)?.run).toMatchObject({
      failureKind: "publish_failed",
      failureDetail: expect.stringContaining(CONFIG_PATH),
    });
  });

  test("writes nothing when the run is stopped while it makes the commit", async () => {
    const world = setUp({ run: APPROVED_RUN, stopDuring: "commitConfig" });

    await world.start();

    expect(world.statuses).toEqual([]);
  });
});

describe("a run that stopped while it published", () => {
  const PUBLISHING: Run = {
    ...APPROVED_RUN,
    phase: "publishing",
    setupVerification: VERIFICATION,
  };

  test("uses the commit that is already on the branch instead of verifying again", async () => {
    const world = setUp({ run: PUBLISHING });

    await world.start();

    expect(world.commands).toEqual([]);
  });

  test("pushes the commit on the branch", async () => {
    const world = setUp({ run: PUBLISHING });

    await world.start();

    expect(world.pushes).toEqual([FACTORY_COMMIT]);
  });

  test("uses the saved result of the commands for the pull request", async () => {
    const world = setUp({ run: PUBLISHING });

    await world.start();

    expect(world.created[0]?.body).toStartWith(
      preparationPrBody({
        draft: DRAFT,
        approval: APPROVED,
        verification: VERIFICATION,
      }),
    );
  });

  test.each<[string, Options]>([
    ["the worktree is gone", { worktreeExists: false }],
    ["the branch is gone", { branchHead: undefined }],
    ["the branch is still at the start commit", { branchHead: START }],
    [
      "the result of the commands was not saved",
      { run: { ...PUBLISHING, setupVerification: null } },
    ],
  ])("verifies again when %s", async (_case, options) => {
    const world = setUp({ run: PUBLISHING, ...options });

    await world.start();

    expect(world.commands.length).toBeGreaterThan(0);
  });

  test("writes nothing when the run is stopped while it looks at the worktree", async () => {
    const world = setUp({ run: PUBLISHING, stopDuring: "hasWorktree" });

    await world.start();

    expect(world.statuses).toEqual([]);
  });
});
