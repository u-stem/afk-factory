import { describe, expect, test } from "bun:test";

import type { PushTargetOutcome } from "@/server/application/check-push-target";
import type { GitWorkspace } from "@/server/application/ports/git-workspace";
import type { PreparationChange } from "@/server/application/ports/preparation-records";
import {
  createRunControl,
  type RunControl,
} from "@/server/application/run-control";
import {
  createVerifyPreparation,
  type PublishOutcome,
  type PublishPreparation,
} from "@/server/application/verify-preparation";
import type { ApprovedConfig, ConfigDraft } from "@/server/domain/config-draft";
import { DEFAULT_FACTORY_SETTINGS } from "@/server/domain/factory-settings";
import type {
  PreparationNotice,
  VerificationRecord,
} from "@/server/domain/preparation-verification";
import {
  newAttempt,
  type Preparation,
} from "@/server/domain/repository-preparation";

const NOW = new Date("2026-12-07T09:00:00.000Z");
const BASE_SHA = "b".repeat(40);
const HEAD_SHA = "c".repeat(40);
const STORED_SHA = "d".repeat(40);
const COMMIT_SHA = "e".repeat(40);
const WORKTREE = "/runs/prep-p1/worktree";
const LIMIT_MS = DEFAULT_FACTORY_SETTINGS.timeLimitMinutes * 60_000;

// 鍵の順を、書くファイルの順(setup、checks、prTemplate、protectedPaths)と変えておく。
const APPROVAL: ApprovedConfig = {
  protectedPaths: ["infra/**"],
  prTemplate: null,
  checks: [
    { run: "bun test", name: "test" },
    { run: "bunx oxlint", name: "lint" },
  ],
  setup: ["bun install"],
};

const DRAFT: ConfigDraft = {
  setup: [
    {
      run: "bun install",
      source: { path: "tools/setup.txt", key: null },
      reason: "deps",
    },
  ],
  checks: [
    {
      name: "test",
      run: "bun test",
      source: null,
      reason: "tests",
    },
  ],
  prTemplate: null,
  protectedPaths: [],
  excluded: [],
  removedChecks: [],
  reviewPoints: [],
  claudeMd: null,
};

const QUEUED: Preparation = {
  ...newAttempt({
    id: "p1",
    repository: { githubId: "R_1", fullName: "acme/web" },
    trigger: "auto",
    baseSha: BASE_SHA,
    now: NOW,
  }),
  state: "verify_queued",
  version: 2,
  draft: DRAFT,
  approval: APPROVAL,
};

const VERIFIED_RECORD: VerificationRecord = {
  commands: [
    { phase: "setup", name: null, run: "bun install", ok: true },
    { phase: "checks", name: "test", run: "bun test", ok: true },
    { phase: "checks", name: "lint", run: "bunx oxlint", ok: true },
  ],
  claudeMd: { kind: "none" },
};

// 前に作ったコミットで、PR を作り直す確かめ。承認は、確かめの結果を残す。
const RETRY: Preparation = {
  ...QUEUED,
  verifiedSha: STORED_SHA,
  commitSha: COMMIT_SHA,
  verification: VERIFIED_RECORD,
};

// CI の判断が済んで、ファクトリーが確かめの順番待ちへ戻した、PR を作り直す確かめ。前の知らせを持ったままである。
const AUTOMATIC_RETRY: Preparation = {
  ...RETRY,
  notice: { kind: "publish_failed", reason: "ci_blocked", detail: null },
};

const PUBLISHED: PublishOutcome = {
  kind: "published",
  branch: "chore/afk-config",
  prNumber: 7,
  prUrl: "https://github.com/acme/web/pull/7",
};

const CONFIRMED_TARGET = {
  fullName: "acme/web",
  githubId: "R_1",
  productIds: [null],
};
const CONFIRMED: PushTargetOutcome = {
  kind: "confirmed",
  target: CONFIRMED_TARGET,
};
const REFUSED_AGAIN: PushTargetOutcome = {
  kind: "refused",
  reason: "access_renamed",
  detail: null,
};

type SyncResult = Awaited<ReturnType<GitWorkspace["sync"]>>;
type CommitResult = Awaited<ReturnType<GitWorkspace["commitConfig"]>>;
type Command = {
  readonly ok: boolean;
  readonly output: string;
  /** 流れたとみなすミリ秒。時刻を、この分だけ進める。 */
  readonly ms: number;
};

type Options = {
  readonly preparation?: Preparation;
  readonly sync?: SyncResult;
  /** 取り込んだ先頭に設定のファイルがあるか。 */
  readonly configAtHead?: boolean;
  readonly diff?: readonly string[];
  readonly created?: boolean;
  /** `changedPaths` が呼ばれるたびに返す値。足りなければ、設定のファイルだけを返す。 */
  readonly changed?: readonly (readonly string[] | undefined)[];
  readonly fileWritten?: boolean;
  readonly commit?: CommitResult;
  readonly commands?: Readonly<Record<string, Partial<Command>>>;
  /** コマンドごとに、呼ばれた順の結果。`commands` の値に重ねる。 */
  readonly sequences?: Readonly<Record<string, readonly Partial<Command>[]>>;
  /** 確かめたコミットで追跡しているファイルのパス。省くと、何もない。 */
  readonly paths?: readonly string[];
  /** 作業のフォルダで、git が `CLAUDE.md` を無視するか。 */
  readonly ignored?: boolean;
  /** `CLAUDE.md` の書き込みが成り立つか。省くと、`fileWritten` に従う。 */
  readonly claudeMdWritten?: boolean;
  /** ファイルを消す操作が成り立つか。省くと成り立つ。 */
  readonly removed?: boolean;
  /** コマンドを流した後に呼ぶ。作業のフォルダの中身(パスから中身への表)を書き換えるのに使う。 */
  readonly onCommand?: (command: string, disk: Map<string, string>) => void;
  readonly publish?: PublishOutcome;
  /** リポジトリの確かめの答え。省くと、確かめられた。 */
  readonly target?: PushTargetOutcome;
  /** 取り込んだ後の、2回目の確かめの答え。省くと、1回目と同じ。 */
  readonly again?: PushTargetOutcome;
  readonly timeLimitMinutes?: number;
  /** 試みの書き換えが成り立つか。省くと成り立つ。 */
  readonly accepts?: (from: string, change: PreparationChange) => boolean;
  readonly removeThrown?: unknown;
  readonly folderThrown?: unknown;
  /** コマンドを流している間に呼ぶ。止める合図を出すのに使う。 */
  readonly duringCommand?: (control: RunControl) => void;
};

function setUp(options: Options = {}) {
  const updates: [string, string, PreparationChange][] = [];
  const calls: string[] = [];
  const runs: [string, string, number][] = [];
  const files: [string, string, string][] = [];
  const commits: string[][] = [];
  // 作業のフォルダの中身(パスから中身への表)と、ファイルの書き込みとコマンドの順。
  const disk = new Map<string, string>();
  const events: string[] = [];
  const commandCounts = new Map<string, number>();
  const published: Parameters<PublishPreparation>[0][] = [];
  // リポジトリを確かめたときの、それまでに流れた手順。
  const targetChecks: string[][] = [];
  const errors: [string, unknown][] = [];
  const forgotten: string[] = [];
  // 確かめの場所を消したときに、git の錠の中にいたか。
  const folderTurns: boolean[] = [];
  let inTurn = false;
  const changed = [...(options.changed ?? [])];
  const control = createRunControl();
  let nowMs = NOW.getTime();
  const verify = createVerifyPreparation({
    preparations: {
      update: (id, from, change) => {
        updates.push([id, from, change]);
        return options.accepts?.(from, change) ?? true;
      },
    },
    git: {
      sync: async (fullName) => {
        calls.push(`sync ${fullName}`);
        return (
          options.sync ?? { ok: true, defaultBranch: "main", sha: HEAD_SHA }
        );
      },
      readFile: async (fullName, sha, path) => {
        calls.push(`readFile ${fullName} ${sha} ${path}`);
        return options.configAtHead === true ? "{}" : undefined;
      },
      treeDiff: async (fullName, from, to) => {
        calls.push(`treeDiff ${fullName} ${from} ${to}`);
        return (options.diff ?? []).map((path) => ({
          status: "M" as const,
          path,
          oldMode: "100644",
          newMode: "100644",
          oldOid: null,
          newOid: null,
          added: 1,
          deleted: 1,
        }));
      },
      createDetachedWorktree: async (fullName, path, sha) => {
        calls.push(`createDetachedWorktree ${fullName} ${path} ${sha}`);
        return options.created ?? true;
      },
      removeWorktree: async (fullName, path, branch) => {
        calls.push(`removeWorktree ${fullName} ${path} ${branch}`);
        if ("removeThrown" in options) throw options.removeThrown;
      },
      changedPaths: async (path) => {
        calls.push(`changedPaths ${path}`);
        return changed.length > 0
          ? changed.shift()
          : [".afk-factory/config.json"];
      },
      writeWorktreeFile: async (path, relativePath, content) => {
        files.push([path, relativePath, content]);
        events.push(`write ${relativePath}`);
        const written =
          relativePath === "CLAUDE.md"
            ? (options.claudeMdWritten ?? options.fileWritten ?? true)
            : (options.fileWritten ?? true);
        if (written) disk.set(relativePath, content);
        return written;
      },
      readWorktreeFile: async (_path, relativePath) => disk.get(relativePath),
      removeWorktreeFile: async (_path, relativePath) => {
        events.push(`remove ${relativePath}`);
        const removed = options.removed ?? true;
        if (removed) disk.delete(relativePath);
        return removed;
      },
      isIgnored: async (_path, relativePath) => {
        events.push(`isIgnored ${relativePath}`);
        return options.ignored ?? false;
      },
      listPaths: async (fullName, sha) => {
        calls.push(`listPaths ${fullName} ${sha}`);
        return options.paths ?? [];
      },
      commitConfig: async (fullName, baseSha, content, message, claudeMd) => {
        commits.push([
          fullName,
          baseSha,
          content,
          message,
          ...(claudeMd === undefined ? [] : [claudeMd]),
        ]);
        return options.commit ?? { ok: true, sha: COMMIT_SHA };
      },
    },
    gitTurn: async (task) => {
      calls.push("turn");
      inTurn = true;
      try {
        return await task();
      } finally {
        inTurn = false;
      }
    },
    commands: {
      run: async (cwd, command, timeoutMs, signal) => {
        runs.push([cwd, command, timeoutMs]);
        events.push(`run ${command}`);
        const called = commandCounts.get(command) ?? 0;
        commandCounts.set(command, called + 1);
        const result = {
          ok: true,
          output: `${command} ran`,
          ms: 0,
          ...options.commands?.[command],
          ...options.sequences?.[command]?.[called],
        };
        options.onCommand?.(command, disk);
        options.duringCommand?.(control);
        nowMs += result.ms;
        return signal.aborted
          ? { ok: false, output: "command was stopped" }
          : { ok: result.ok, output: result.output };
      },
    },
    settings: {
      get: () => ({
        ...DEFAULT_FACTORY_SETTINGS,
        timeLimitMinutes:
          options.timeLimitMinutes ?? DEFAULT_FACTORY_SETTINGS.timeLimitMinutes,
      }),
    },
    configs: {
      forget: (fullName) => {
        forgotten.push(`forget ${fullName}`);
      },
    },
    blocks: {
      clearConfig: (fullName) => {
        forgotten.push(`clearConfig ${fullName}`);
      },
    },
    checkPushTarget: async () => {
      targetChecks.push([...calls, ...runs.map(([, command]) => command)]);
      const second = targetChecks.length > 1;
      return (
        (second ? options.again : options.target) ?? options.target ?? CONFIRMED
      );
    },
    publish: async (input) => {
      published.push(input);
      return options.publish ?? PUBLISHED;
    },
    control,
    folders: {
      path: (id) => `/runs/${id}`,
      remove: async (id) => {
        calls.push(`removeFolder ${id}`);
        folderTurns.push(inTurn);
        if ("folderThrown" in options) throw options.folderThrown;
      },
    },
    clock: { now: () => new Date(nowMs) },
    onError: (message, error) => {
      errors.push([message, error]);
    },
  });
  const run = () => verify(options.preparation ?? QUEUED);
  return {
    run,
    updates,
    calls,
    runs,
    files,
    commits,
    events,
    published,
    targetChecks,
    errors,
    forgotten,
    folderTurns,
    control,
  };
}

// 最後に書いた中身。
function lastChange(
  updates: readonly [string, string, PreparationChange][],
): PreparationChange | undefined {
  return updates.at(-1)?.[2];
}

describe("createVerifyPreparation", () => {
  test("starts the verification by moving it from the queue", async () => {
    const { run, updates } = setUp();

    await run();

    expect(updates[0]).toEqual([
      "p1",
      "verify_queued",
      { state: "verifying", updatedAt: NOW },
    ]);
  });

  test("does nothing else when another action took the queued attempt first", async () => {
    const { run, updates, calls } = setUp({
      accepts: (from) => from !== "verify_queued",
    });

    await run();

    expect([updates.length, calls]).toEqual([1, []]);
  });

  test("checks the repository before it syncs or runs anything", async () => {
    const { run, targetChecks } = setUp();

    await run();

    expect(targetChecks[0]).toEqual([]);
  });

  test("checks the repository again after the sync and before the worktree or any command", async () => {
    const { run, targetChecks } = setUp();

    await run();

    expect(targetChecks[1]).toEqual([
      "turn",
      "sync acme/web",
      `readFile acme/web ${HEAD_SHA} .afk-factory/config.json`,
      `treeDiff acme/web ${"b".repeat(40)} ${HEAD_SHA}`,
    ]);
  });

  test("checks the repository only once when the sync fails", async () => {
    const { run, targetChecks } = setUp({
      sync: { ok: false, detail: "offline" },
    });

    await run();

    expect(targetChecks).toHaveLength(1);
  });

  describe("when the second check of the repository does not hold", () => {
    test.each<[string, PushTargetOutcome, PreparationNotice]>([
      [
        "refuses",
        { kind: "refused", reason: "access_no_push", detail: null },
        { kind: "publish_failed", reason: "access_no_push", detail: null },
      ],
      [
        "cannot be made",
        { kind: "refused", reason: "access_unchecked", detail: "gh_timeout" },
        {
          kind: "publish_failed",
          reason: "access_unchecked",
          detail: "gh_timeout",
        },
      ],
      [
        "answers another ID",
        {
          kind: "confirmed",
          target: { ...CONFIRMED_TARGET, githubId: "R_9" },
        },
        { kind: "publish_failed", reason: "access_renamed", detail: null },
      ],
      [
        "answers another name",
        {
          kind: "confirmed",
          target: { ...CONFIRMED_TARGET, fullName: "acme/other" },
        },
        { kind: "publish_failed", reason: "access_renamed", detail: null },
      ],
      [
        "answers other products",
        {
          kind: "confirmed",
          target: { ...CONFIRMED_TARGET, productIds: ["store"] },
        },
        { kind: "publish_failed", reason: "access_renamed", detail: null },
      ],
    ])("returns to approval when it %s", async (_case, again, notice) => {
      const { run, updates } = setUp({ again });

      await run();

      expect(lastChange(updates)).toEqual({
        state: "awaiting_approval",
        version: 3,
        notice,
        updatedAt: NOW,
      });
    });

    test("creates no worktree", async () => {
      const { run, calls } = setUp({ again: REFUSED_AGAIN });

      await run();

      expect(
        calls.some((call) => call.startsWith("createDetachedWorktree")),
      ).toBe(false);
    });

    test("runs no command", async () => {
      const { run, runs } = setUp({ again: REFUSED_AGAIN });

      await run();

      expect(runs).toEqual([]);
    });

    test("publishes nothing", async () => {
      const { run, published } = setUp({ again: REFUSED_AGAIN });

      await run();

      expect(published).toEqual([]);
    });
  });

  describe("when the repository is refused", () => {
    const REFUSED: PushTargetOutcome = {
      kind: "refused",
      reason: "access_renamed",
      detail: null,
    };

    test("returns to approval with the access notice and keeps the saved result", async () => {
      const { run, updates } = setUp({ target: REFUSED });

      await run();

      expect(lastChange(updates)).toEqual({
        state: "awaiting_approval",
        version: 3,
        notice: {
          kind: "publish_failed",
          reason: "access_renamed",
          detail: null,
        },
        updatedAt: NOW,
      });
    });

    test("carries the detail of a check that could not be made", async () => {
      const { run, updates } = setUp({
        target: {
          kind: "refused",
          reason: "access_unchecked",
          detail: "gh_network",
        },
      });

      await run();

      expect(lastChange(updates)).toMatchObject({
        notice: { reason: "access_unchecked", detail: "gh_network" },
      });
    });

    test("fetches nothing and creates no worktree", async () => {
      const { run, calls } = setUp({ target: REFUSED });

      await run();

      expect(calls).toEqual([]);
    });

    test("runs no command", async () => {
      const { run, runs } = setUp({ target: REFUSED });

      await run();

      expect(runs).toEqual([]);
    });

    test("publishes nothing", async () => {
      const { run, published } = setUp({ target: REFUSED });

      await run();

      expect(published).toEqual([]);
    });
  });

  test("syncs the repository in the git turn", async () => {
    const { run, calls } = setUp();

    await run();

    expect(calls.slice(0, 2)).toEqual(["turn", "sync acme/web"]);
  });

  test("returns to approval with the unsynced notice when the sync fails", async () => {
    const { run, updates } = setUp({ sync: { ok: false, detail: "offline" } });

    await run();

    expect(lastChange(updates)).toEqual({
      state: "awaiting_approval",
      version: 3,
      notice: { kind: "unsynced" },
      verification: null,
      updatedAt: NOW,
    });
  });

  test("does not create a worktree when the sync fails", async () => {
    const { run, calls } = setUp({ sync: { ok: false, detail: "offline" } });

    await run();

    expect(calls).toEqual(["turn", "sync acme/web"]);
  });

  test("marks the preparation done when the synced head already has the config", async () => {
    const { run, updates } = setUp({ configAtHead: true });

    await run();

    expect(lastChange(updates)).toEqual({
      state: "done",
      finishedAt: NOW,
      updatedAt: NOW,
    });
  });

  test("forgets the config check and clears the config marks when the synced head already has the config", async () => {
    const { run, forgotten } = setUp({ configAtHead: true });

    await run();

    expect(forgotten).toEqual(["clearConfig acme/web", "forget acme/web"]);
  });

  test("keeps the config check and the config marks when the attempt left the verifying state before it was done", async () => {
    const { run, forgotten } = setUp({
      configAtHead: true,
      accepts: (_, change) => change.state !== "done",
    });

    await run();

    expect(forgotten).toEqual([]);
  });

  test("keeps the config check and the config marks when the verification opens a pull request", async () => {
    const { run, forgotten } = setUp();

    await run();

    expect(forgotten).toEqual([]);
  });

  test("reads the config file at the synced head", async () => {
    const { run, calls } = setUp({ configAtHead: true });

    await run();

    expect(calls).toContain(
      `readFile acme/web ${HEAD_SHA} .afk-factory/config.json`,
    );
  });

  test("compares the drafted commit with the synced head", async () => {
    const { run, calls } = setUp();

    await run();

    expect(calls).toContain(`treeDiff acme/web ${BASE_SHA} ${HEAD_SHA}`);
  });

  test("returns to approval with the watched paths that changed since the draft", async () => {
    const { run, updates } = setUp({
      diff: ["README.md", "web/package.json", "tools/setup.txt"],
    });

    await run();

    expect(lastChange(updates)).toEqual({
      state: "awaiting_approval",
      version: 3,
      notice: {
        kind: "changed",
        paths: ["web/package.json", "tools/setup.txt"],
        truncated: false,
      },
      verification: null,
      updatedAt: NOW,
    });
  });

  test("cuts the changed paths in the notice", async () => {
    const diff = Array.from({ length: 21 }, (_, i) => `p${i}/package.json`);
    const { run, updates } = setUp({ diff });

    await run();

    expect(lastChange(updates)?.notice).toEqual({
      kind: "changed",
      paths: diff.slice(0, 20),
      truncated: true,
    });
  });

  test("goes on when only unwatched paths changed", async () => {
    const { run, updates } = setUp({ diff: ["README.md"] });

    await run();

    expect(lastChange(updates)?.state).toBe("in_review");
  });

  test("creates a detached worktree at the synced head under the runs folder", async () => {
    const { run, calls } = setUp();

    await run();

    expect(calls).toContain(
      `createDetachedWorktree acme/web ${WORKTREE} ${HEAD_SHA}`,
    );
  });

  test("returns to approval with the unexpected notice when the worktree cannot be created", async () => {
    const { run, updates } = setUp({ created: false });

    await run();

    expect(lastChange(updates)?.notice).toEqual({ kind: "unexpected" });
  });

  test("writes the approved config into the worktree in the file key order", async () => {
    const { run, files } = setUp();

    await run();

    expect(files).toEqual([
      [
        WORKTREE,
        ".afk-factory/config.json",
        `{
  "setup": [
    "bun install"
  ],
  "checks": [
    {
      "name": "test",
      "run": "bun test"
    },
    {
      "name": "lint",
      "run": "bunx oxlint"
    }
  ],
  "prTemplate": null,
  "protectedPaths": [
    "infra/**"
  ]
}
`,
      ],
    ]);
  });

  test("returns to approval with the unexpected notice when the config cannot be written", async () => {
    const { run, updates } = setUp({ fileWritten: false });

    await run();

    expect(lastChange(updates)?.notice).toEqual({ kind: "unexpected" });
  });

  test("runs the setup and then the checks in the worktree", async () => {
    const { run, runs } = setUp();

    await run();

    expect(runs.map(([cwd, command]) => [cwd, command])).toEqual([
      [WORKTREE, "bun install"],
      [WORKTREE, "bun test"],
      [WORKTREE, "bunx oxlint"],
    ]);
  });

  test("returns to approval with the failed setup command and its output tail", async () => {
    const output = `${"x".repeat(1000)}${"y".repeat(4000)}`;
    const { run, updates } = setUp({
      commands: { "bun install": { ok: false, output } },
    });

    await run();

    expect(lastChange(updates)).toEqual({
      state: "awaiting_approval",
      version: 3,
      notice: {
        kind: "check_failed",
        phase: "setup",
        name: null,
        run: "bun install",
        outputTail: "y".repeat(4000),
      },
      verification: {
        commands: [
          { phase: "setup", name: null, run: "bun install", ok: false },
        ],
        claudeMd: { kind: "none" },
      },
      updatedAt: NOW,
    });
  });

  test("returns to approval with the failed check and the commands that ran", async () => {
    const { run, updates } = setUp({
      commands: { "bun test": { ok: false, output: "1 failed" } },
    });

    await run();

    expect(lastChange(updates)).toEqual({
      state: "awaiting_approval",
      version: 3,
      notice: {
        kind: "check_failed",
        phase: "checks",
        name: "test",
        run: "bun test",
        outputTail: "1 failed",
      },
      verification: {
        commands: [
          { phase: "setup", name: null, run: "bun install", ok: true },
          { phase: "checks", name: "test", run: "bun test", ok: false },
        ],
        claudeMd: { kind: "none" },
      },
      updatedAt: NOW,
    });
  });

  test("does not run the checks after a failed setup", async () => {
    const { run, runs } = setUp({
      commands: { "bun install": { ok: false } },
    });

    await run();

    expect(runs.map(([, command]) => command)).toEqual(["bun install"]);
  });

  test.each([
    { phase: "setup", changed: [["a.txt", ".afk-factory/config.json"]] },
    {
      phase: "checks",
      changed: [
        [".afk-factory/config.json"],
        [".afk-factory/config.json", "a.txt"],
      ],
    },
  ])(
    "returns to approval with the files that the $phase left besides the config",
    async ({ phase, changed }) => {
      const { run, updates } = setUp({ changed });

      await run();

      expect(lastChange(updates)?.notice).toEqual({
        kind: "leftover",
        phase,
        paths: ["a.txt"],
        truncated: false,
      });
    },
  );

  test("cuts the leftover paths in the notice", async () => {
    const leftover = Array.from({ length: 21 }, (_, i) => `f${i}.txt`);
    const { run, updates } = setUp({ changed: [leftover] });

    await run();

    expect(lastChange(updates)?.notice).toEqual({
      kind: "leftover",
      phase: "setup",
      paths: leftover.slice(0, 20),
      truncated: true,
    });
  });

  test("returns to approval with the unexpected notice when the worktree changes cannot be read", async () => {
    const { run, updates } = setUp({ changed: [undefined] });

    await run();

    expect(lastChange(updates)?.notice).toEqual({ kind: "unexpected" });
  });

  test("passes the time left of the shared limit to each command", async () => {
    const { run, runs } = setUp({
      commands: { "bun install": { ms: 1000 }, "bun test": { ms: 2000 } },
    });

    await run();

    expect(runs.map(([, , timeoutMs]) => timeoutMs)).toEqual([
      LIMIT_MS,
      LIMIT_MS - 1000,
      LIMIT_MS - 3000,
    ]);
  });

  test("fails the command that has no time left without running it", async () => {
    const { run, runs } = setUp({
      timeLimitMinutes: 5,
      commands: { "bun install": { ms: 5 * 60_000 } },
    });

    await run();

    expect(runs.map(([, command]) => command)).toEqual(["bun install"]);
  });

  test("returns to approval with the time limit as the output of the command that had no time left", async () => {
    const { run, updates } = setUp({
      timeLimitMinutes: 5,
      commands: { "bun install": { ms: 5 * 60_000 } },
    });

    await run();

    expect(lastChange(updates)?.notice).toEqual({
      kind: "check_failed",
      phase: "checks",
      name: "test",
      run: "bun test",
      outputTail: "the time limit of 5 minutes was used up before this command",
    });
  });

  test("commits the config onto the verified commit", async () => {
    const { run, commits, files } = setUp();

    await run();

    expect(commits).toEqual([
      [
        "acme/web",
        HEAD_SHA,
        files[0]?.[2] ?? "",
        "chore: add .afk-factory/config.json",
      ],
    ]);
  });

  test("returns to approval with the commit failure", async () => {
    const { run, updates } = setUp({
      commit: { ok: false, reason: "unexpected_tree" },
    });

    await run();

    expect(lastChange(updates)).toEqual({
      state: "awaiting_approval",
      version: 3,
      notice: {
        kind: "publish_failed",
        reason: "commit_failed",
        detail: "unexpected_tree",
      },
      verification: VERIFIED_RECORD,
      updatedAt: NOW,
    });
  });

  test("saves the verified commit, the commit and the commands before publishing", async () => {
    const { run, updates } = setUp();

    await run();

    expect(updates[1]).toEqual([
      "p1",
      "verifying",
      {
        verifiedSha: HEAD_SHA,
        commitSha: COMMIT_SHA,
        verification: VERIFIED_RECORD,
        updatedAt: NOW,
      },
    ]);
  });

  test("does not publish when the attempt left the verifying state before the save", async () => {
    const { run, published } = setUp({
      accepts: (from, change) =>
        from === "verify_queued" || change.commitSha === undefined,
    });

    await run();

    expect(published).toEqual([]);
  });

  test("publishes the saved attempt from the worktree to the default branch", async () => {
    const { run, published } = setUp();

    await run();

    expect(
      published.map(({ preparation, worktree, defaultBranch }) => [
        preparation,
        worktree,
        defaultBranch,
      ]),
    ).toEqual([
      [
        {
          ...QUEUED,
          state: "verifying",
          verifiedSha: HEAD_SHA,
          commitSha: COMMIT_SHA,
          verification: VERIFIED_RECORD,
          updatedAt: NOW,
        },
        WORKTREE,
        "main",
      ],
    ]);
  });

  test("puts the published attempt in review with its pull request", async () => {
    const { run, updates } = setUp();

    await run();

    expect(lastChange(updates)).toEqual({
      state: "in_review",
      branch: "chore/afk-config",
      prNumber: 7,
      prUrl: "https://github.com/acme/web/pull/7",
      updatedAt: NOW,
    });
  });

  test("returns to approval with the publish failure and keeps the commands", async () => {
    const { run, updates } = setUp({
      publish: {
        kind: "failed",
        reason: "push_failed",
        detail: "denied",
        branch: null,
      },
    });

    await run();

    expect(lastChange(updates)).toEqual({
      state: "awaiting_approval",
      version: 3,
      notice: {
        kind: "publish_failed",
        reason: "push_failed",
        detail: "denied",
      },
      verification: VERIFIED_RECORD,
      updatedAt: NOW,
    });
  });

  test("keeps the pushed branch when the pull request could not be opened", async () => {
    const { run, updates } = setUp({
      publish: {
        kind: "failed",
        reason: "pr_failed",
        detail: "HTTP 422",
        branch: "chore/afk-config",
      },
    });

    await run();

    expect(lastChange(updates)?.branch).toBe("chore/afk-config");
  });

  test("leaves the branch alone when nothing was pushed", async () => {
    const { run, updates } = setUp({
      publish: {
        kind: "failed",
        reason: "push_failed",
        detail: "denied",
        branch: null,
      },
    });

    await run();

    expect(lastChange(updates)).not.toHaveProperty("branch");
  });

  test("removes the worktree and the folder after the verification", async () => {
    const { run, calls } = setUp();

    await run();

    expect(calls.slice(-3)).toEqual([
      "turn",
      `removeWorktree acme/web ${WORKTREE} null`,
      "removeFolder prep-p1",
    ]);
  });

  test("removes the folder in the git turn of the worktree", async () => {
    const { run, folderTurns } = setUp();

    await run();

    expect(folderTurns).toEqual([true]);
  });

  test("removes the folder even when the worktree cannot be removed", async () => {
    const { run, calls } = setUp({ removeThrown: new Error("locked") });

    await run();

    expect(calls.at(-1)).toBe("removeFolder prep-p1");
  });

  test.each([
    {
      label: "worktree",
      options: { removeThrown: new Error("locked") },
      message: "Failed to remove the worktree of preparation p1:",
    },
    {
      label: "folder",
      options: { folderThrown: new Error("busy") },
      message: "Failed to remove the folder of preparation p1:",
    },
  ])(
    "reports a $label that cannot be removed",
    async ({ options, message }) => {
      const { run, errors } = setUp(options);

      await run();

      expect(errors.map(([text]) => text)).toEqual([message]);
    },
  );

  test("keeps the result when the worktree cannot be removed", async () => {
    const { run, updates } = setUp({ removeThrown: new Error("locked") });

    await run();

    expect(lastChange(updates)?.state).toBe("in_review");
  });

  test("ends the flow", async () => {
    const { run, control } = setUp();

    await run();

    expect(control.isActive("p1")).toBe(false);
  });

  test("writes nothing after a stop", async () => {
    const { run, updates } = setUp({
      duringCommand: (control) => control.stopAll(),
    });

    await run();

    expect(updates.length).toBe(1);
  });

  test("keeps the worktree after a stop", async () => {
    const { run, calls } = setUp({
      duringCommand: (control) => control.stopAll(),
    });

    await run();

    expect(calls.some((call) => call.startsWith("removeWorktree"))).toBe(false);
  });

  test("ends the flow after a stop", async () => {
    const { run, control } = setUp({
      duringCommand: (stopper) => stopper.stopAll(),
    });

    await run();

    expect(control.hasActive()).toBe(false);
  });

  test("reports an unexpected error", async () => {
    const { run, errors } = setUp({ fileWritten: false });

    await run();

    expect(errors.map(([text]) => text)).toEqual([
      "Failed to verify preparation p1:",
    ]);
  });

  test.each([
    { label: "approval", preparation: { ...QUEUED, approval: null } },
    { label: "draft", preparation: { ...QUEUED, draft: null } },
    { label: "drafted commit", preparation: { ...QUEUED, baseSha: null } },
    {
      label: "verified commit of a retry",
      preparation: { ...RETRY, verifiedSha: null },
    },
  ])(
    "returns to approval with the unexpected notice for an attempt without the $label",
    async ({ preparation }) => {
      const { run, updates } = setUp({ preparation });

      await run();

      expect(lastChange(updates)).toEqual({
        state: "awaiting_approval",
        version: 3,
        notice: { kind: "unexpected" },
        updatedAt: NOW,
      });
    },
  );

  describe("a retry the factory queued after a CI decision", () => {
    test("compares the verified commit with the synced head", async () => {
      const { run, calls } = setUp({ preparation: AUTOMATIC_RETRY });

      await run();

      expect(calls).toContain(`treeDiff acme/web ${STORED_SHA} ${HEAD_SHA}`);
    });

    test("returns to approval with the watched paths that changed since the verification", async () => {
      const { run, updates } = setUp({
        preparation: AUTOMATIC_RETRY,
        diff: ["web/package.json"],
      });

      await run();

      expect(lastChange(updates)?.notice).toEqual({
        kind: "changed",
        paths: ["web/package.json"],
        truncated: false,
      });
    });

    test("publishes the stored commit when no watched path changed", async () => {
      const { run, published } = setUp({
        preparation: AUTOMATIC_RETRY,
        diff: ["README.md"],
      });

      await run();

      expect(published).toHaveLength(1);
    });

    test("creates the worktree at the stored verified commit", async () => {
      const { run, calls } = setUp({
        preparation: AUTOMATIC_RETRY,
        diff: ["README.md"],
      });

      await run();

      expect(calls).toContain(
        `createDetachedWorktree acme/web ${WORKTREE} ${STORED_SHA}`,
      );
    });

    test("runs no command", async () => {
      const { run, runs } = setUp({ preparation: AUTOMATIC_RETRY });

      await run();

      expect(runs).toEqual([]);
    });
  });

  describe("a retry of the publish", () => {
    test("marks the preparation done when the synced head already has the config", async () => {
      const { run, updates } = setUp({
        preparation: RETRY,
        configAtHead: true,
      });

      await run();

      expect(lastChange(updates)?.state).toBe("done");
    });

    test("does not compare the commits", async () => {
      const { run, calls } = setUp({
        preparation: RETRY,
        diff: ["package.json"],
      });

      await run();

      expect(calls.some((call) => call.startsWith("treeDiff"))).toBe(false);
    });

    test("creates the worktree at the stored verified commit", async () => {
      const { run, calls } = setUp({ preparation: RETRY });

      await run();

      expect(calls).toContain(
        `createDetachedWorktree acme/web ${WORKTREE} ${STORED_SHA}`,
      );
    });

    test("runs no command", async () => {
      const { run, runs } = setUp({ preparation: RETRY });

      await run();

      expect(runs).toEqual([]);
    });

    test("makes no new commit", async () => {
      const { run, commits } = setUp({ preparation: RETRY });

      await run();

      expect(commits).toEqual([]);
    });

    test("publishes the stored commands of the verification", async () => {
      const { run, published } = setUp({ preparation: RETRY });

      await run();

      expect(published[0]?.preparation.verification).toEqual(VERIFIED_RECORD);
    });

    test("keeps the stored commands of the verification when it fails unexpectedly", async () => {
      const { run, updates } = setUp({ preparation: RETRY, created: false });

      await run();

      expect(lastChange(updates)).toEqual({
        state: "awaiting_approval",
        version: 3,
        notice: { kind: "unexpected" },
        updatedAt: NOW,
      });
    });

    test("publishes the stored commit", async () => {
      const { run, published } = setUp({ preparation: RETRY });

      await run();

      expect(published[0]?.preparation).toEqual({
        ...RETRY,
        state: "verifying",
        updatedAt: NOW,
      });
    });
  });
});

const CLAUDE_MD = "# web\n\nA web app.\n";
const CONFIG_FILE = ".afk-factory/config.json";
const COMMIT_MESSAGE_BOTH = "chore: add .afk-factory/config.json and CLAUDE.md";

// 承認で、案の `CLAUDE.md` を足すとした、確かめの順番待ち。
const WITH_CLAUDE_MD: Preparation = {
  ...QUEUED,
  draft: { ...DRAFT, claudeMd: CLAUDE_MD },
  approvalClaudeMd: true,
};

const ADDED_RECORD: VerificationRecord = {
  ...VERIFIED_RECORD,
  claudeMd: { kind: "added" },
};

// `CLAUDE.md` を足したコミットで、PR を作り直す確かめ。
const RETRY_ADDED: Preparation = {
  ...WITH_CLAUDE_MD,
  verifiedSha: STORED_SHA,
  commitSha: COMMIT_SHA,
  verification: ADDED_RECORD,
};

const AUTOMATIC_RETRY_ADDED: Preparation = {
  ...RETRY_ADDED,
  notice: { kind: "publish_failed", reason: "ci_blocked", detail: null },
};

// 保存した確かめの中の、`CLAUDE.md` の結果。
function savedClaudeMd(
  updates: readonly [string, string, PreparationChange][],
) {
  return updates[1]?.[2].verification?.claudeMd;
}

describe("createVerifyPreparation with a CLAUDE.md", () => {
  describe("when the approval did not ask for it", () => {
    test.each([
      {
        label: "the approval left it out",
        preparation: { ...WITH_CLAUDE_MD, approvalClaudeMd: false },
      },
      {
        label: "the draft has none",
        preparation: { ...QUEUED, approvalClaudeMd: true },
      },
    ])("writes only the config when $label", async ({ preparation }) => {
      const { run, files } = setUp({ preparation });

      await run();

      expect(files.map(([, path]) => path)).toEqual([CONFIG_FILE]);
    });

    test("lists no tracked files", async () => {
      const { run, calls } = setUp({
        preparation: { ...WITH_CLAUDE_MD, approvalClaudeMd: false },
      });

      await run();

      expect(calls.some((call) => call.startsWith("listPaths"))).toBe(false);
    });

    test("records none", async () => {
      const { run, updates } = setUp({
        preparation: { ...WITH_CLAUDE_MD, approvalClaudeMd: false },
      });

      await run();

      expect(savedClaudeMd(updates)).toEqual({ kind: "none" });
    });
  });

  describe("when it is added", () => {
    test("lists the tracked files of the verified commit", async () => {
      const { run, calls } = setUp({ preparation: WITH_CLAUDE_MD });

      await run();

      expect(calls).toContain(`listPaths acme/web ${HEAD_SHA}`);
    });

    test("writes the CLAUDE.md of the draft into the worktree", async () => {
      const { run, files } = setUp({ preparation: WITH_CLAUDE_MD });

      await run();

      expect(files[1]).toEqual([WORKTREE, "CLAUDE.md", CLAUDE_MD]);
    });

    test("writes both files and asks git about the ignore before the first command", async () => {
      const { run, events } = setUp({ preparation: WITH_CLAUDE_MD });

      await run();

      expect(events.slice(0, 4)).toEqual([
        `write ${CONFIG_FILE}`,
        "write CLAUDE.md",
        "isIgnored CLAUDE.md",
        "run bun install",
      ]);
    });

    test("commits the CLAUDE.md with the config under the title of both", async () => {
      const { run, commits, files } = setUp({ preparation: WITH_CLAUDE_MD });

      await run();

      expect(commits).toEqual([
        [
          "acme/web",
          HEAD_SHA,
          files[0]?.[2] ?? "",
          COMMIT_MESSAGE_BOTH,
          CLAUDE_MD,
        ],
      ]);
    });

    test("saves the added outcome with the commands", async () => {
      const { run, updates } = setUp({ preparation: WITH_CLAUDE_MD });

      await run();

      expect(updates[1]?.[2].verification).toEqual(ADDED_RECORD);
    });

    test("keeps the added outcome when the commit fails", async () => {
      const { run, updates } = setUp({
        preparation: WITH_CLAUDE_MD,
        commit: { ok: false, reason: "unexpected_tree" },
      });

      await run();

      expect(lastChange(updates)?.verification).toEqual(ADDED_RECORD);
    });

    test("returns to approval with the unexpected notice when the CLAUDE.md cannot be written", async () => {
      const { run, updates } = setUp({
        preparation: WITH_CLAUDE_MD,
        claudeMdWritten: false,
      });

      await run();

      expect(lastChange(updates)?.notice).toEqual({ kind: "unexpected" });
    });
  });

  describe("when the verified commit already has an instruction file", () => {
    test.each(["CLAUDE.md", "AGENTS.md", ".claude/CLAUDE.md", "claude.md"])(
      "records %s as existing",
      async (path) => {
        const { run, updates } = setUp({
          preparation: WITH_CLAUDE_MD,
          paths: ["README.md", path],
        });

        await run();

        expect(savedClaudeMd(updates)).toEqual({ kind: "exists", path });
      },
    );

    test("writes only the config", async () => {
      const { run, files } = setUp({
        preparation: WITH_CLAUDE_MD,
        paths: ["AGENTS.md"],
      });

      await run();

      expect(files.map(([, path]) => path)).toEqual([CONFIG_FILE]);
    });

    test("commits only the config under the title of the config", async () => {
      const { run, commits, files } = setUp({
        preparation: WITH_CLAUDE_MD,
        paths: ["AGENTS.md"],
      });

      await run();

      expect(commits).toEqual([
        [
          "acme/web",
          HEAD_SHA,
          files[0]?.[2] ?? "",
          "chore: add .afk-factory/config.json",
        ],
      ]);
    });

    test("still runs the commands", async () => {
      const { run, runs } = setUp({
        preparation: WITH_CLAUDE_MD,
        paths: ["AGENTS.md"],
      });

      await run();

      expect(runs).toHaveLength(3);
    });
  });

  describe("when git ignores the CLAUDE.md", () => {
    test("removes the CLAUDE.md before the first command", async () => {
      const { run, events } = setUp({
        preparation: WITH_CLAUDE_MD,
        ignored: true,
      });

      await run();

      expect(events.slice(0, 5)).toEqual([
        `write ${CONFIG_FILE}`,
        "write CLAUDE.md",
        "isIgnored CLAUDE.md",
        "remove CLAUDE.md",
        "run bun install",
      ]);
    });

    test("records the ignored outcome", async () => {
      const { run, updates } = setUp({
        preparation: WITH_CLAUDE_MD,
        ignored: true,
      });

      await run();

      expect(savedClaudeMd(updates)).toEqual({ kind: "ignored" });
    });

    test("commits only the config", async () => {
      const { run, commits } = setUp({
        preparation: WITH_CLAUDE_MD,
        ignored: true,
      });

      await run();

      expect(commits[0]).toHaveLength(4);
    });

    test("returns to approval with the unexpected notice when the CLAUDE.md cannot be removed", async () => {
      const { run, updates } = setUp({
        preparation: WITH_CLAUDE_MD,
        ignored: true,
        removed: false,
      });

      await run();

      expect(lastChange(updates)?.notice).toEqual({ kind: "unexpected" });
    });
  });

  describe("when a check fails while the CLAUDE.md is written", () => {
    // 最初の `bun test` は、`CLAUDE.md` があるので落ちる。
    const FAILS_FIRST = { "bun test": [{ ok: false, output: "too long" }, {}] };

    test("removes the CLAUDE.md and runs the checks again from the first one", async () => {
      const { run, events } = setUp({
        preparation: WITH_CLAUDE_MD,
        sequences: FAILS_FIRST,
      });

      await run();

      expect(events.slice(3)).toEqual([
        "run bun install",
        "run bun test",
        "remove CLAUDE.md",
        "run bun test",
        "run bunx oxlint",
      ]);
    });

    test("runs the checks again from the first one when a later check failed", async () => {
      const { run, runs } = setUp({
        preparation: WITH_CLAUDE_MD,
        sequences: { "bunx oxlint": [{ ok: false }, {}] },
      });

      await run();

      expect(runs.map(([, command]) => command)).toEqual([
        "bun install",
        "bun test",
        "bunx oxlint",
        "bun test",
        "bunx oxlint",
      ]);
    });

    test("records the dropped outcome with the commands of the run that passed", async () => {
      const { run, updates } = setUp({
        preparation: WITH_CLAUDE_MD,
        sequences: FAILS_FIRST,
      });

      await run();

      expect(updates[1]?.[2].verification).toEqual({
        ...VERIFIED_RECORD,
        claudeMd: { kind: "dropped" },
      });
    });

    test("commits only the config", async () => {
      const { run, commits } = setUp({
        preparation: WITH_CLAUDE_MD,
        sequences: FAILS_FIRST,
      });

      await run();

      expect(commits[0]).toHaveLength(4);
    });

    test("publishes after the checks passed without the CLAUDE.md", async () => {
      const { run, updates } = setUp({
        preparation: WITH_CLAUDE_MD,
        sequences: FAILS_FIRST,
      });

      await run();

      expect(lastChange(updates)?.state).toBe("in_review");
    });

    test("returns the command that failed in the second run", async () => {
      const { run, updates } = setUp({
        preparation: WITH_CLAUDE_MD,
        sequences: {
          ...FAILS_FIRST,
          "bunx oxlint": [{ ok: false, output: "second" }],
        },
      });

      await run();

      expect(lastChange(updates)).toEqual({
        state: "awaiting_approval",
        version: 3,
        notice: {
          kind: "check_failed",
          phase: "checks",
          name: "lint",
          run: "bunx oxlint",
          outputTail: "second",
        },
        verification: {
          commands: [
            { phase: "setup", name: null, run: "bun install", ok: true },
            { phase: "checks", name: "test", run: "bun test", ok: true },
            { phase: "checks", name: "lint", run: "bunx oxlint", ok: false },
          ],
          claudeMd: { kind: "none" },
        },
        updatedAt: NOW,
      });
    });

    test("returns the first check of the second run when it fails again", async () => {
      const { run, updates } = setUp({
        preparation: WITH_CLAUDE_MD,
        sequences: {
          "bun test": [
            { ok: false, output: "first" },
            { ok: false, output: "second" },
          ],
        },
      });

      await run();

      expect(lastChange(updates)).toMatchObject({
        notice: { run: "bun test", outputTail: "second" },
        verification: {
          commands: [
            { phase: "setup", name: null, run: "bun install", ok: true },
            { phase: "checks", name: "test", run: "bun test", ok: false },
          ],
        },
      });
    });

    test("shares the time limit with the second run", async () => {
      const { run, runs } = setUp({
        preparation: WITH_CLAUDE_MD,
        commands: { "bun install": { ms: 1000 } },
        sequences: { "bun test": [{ ok: false, ms: 2000 }, {}] },
      });

      await run();

      expect(runs.map(([, , timeoutMs]) => timeoutMs)).toEqual([
        LIMIT_MS,
        LIMIT_MS - 1000,
        LIMIT_MS - 3000,
        LIMIT_MS - 3000,
      ]);
    });

    test("does not run again when the time limit is used up", async () => {
      const { run, events } = setUp({
        preparation: WITH_CLAUDE_MD,
        timeLimitMinutes: 5,
        commands: { "bun install": { ms: 5 * 60_000 } },
      });

      await run();

      expect(events.slice(3)).toEqual(["run bun install"]);
    });

    test("reports the command that had no time left when the time limit is used up", async () => {
      const { run, updates } = setUp({
        preparation: WITH_CLAUDE_MD,
        timeLimitMinutes: 5,
        commands: { "bun install": { ms: 5 * 60_000 } },
      });

      await run();

      expect(lastChange(updates)?.notice).toMatchObject({
        kind: "check_failed",
        run: "bun test",
      });
    });

    test("returns to approval with the unexpected notice when the CLAUDE.md cannot be removed", async () => {
      const { run, updates } = setUp({
        preparation: WITH_CLAUDE_MD,
        sequences: FAILS_FIRST,
        removed: false,
      });

      await run();

      expect(lastChange(updates)?.notice).toEqual({ kind: "unexpected" });
    });

    test("does not run the checks again after a failed setup", async () => {
      const { run, events } = setUp({
        preparation: WITH_CLAUDE_MD,
        commands: { "bun install": { ok: false } },
      });

      await run();

      expect(events.slice(3)).toEqual(["run bun install"]);
    });

    test("does not run the checks again after files were left", async () => {
      const { run, runs } = setUp({
        preparation: WITH_CLAUDE_MD,
        changed: [
          [CONFIG_FILE, "CLAUDE.md"],
          [CONFIG_FILE, "CLAUDE.md", "a.txt"],
        ],
      });

      await run();

      expect(runs).toHaveLength(3);
    });
  });

  describe("the files left in the worktree", () => {
    test("does not count the CLAUDE.md that is as it was written", async () => {
      const { run, updates } = setUp({
        preparation: WITH_CLAUDE_MD,
        changed: [
          [CONFIG_FILE, "CLAUDE.md"],
          [CONFIG_FILE, "CLAUDE.md"],
        ],
      });

      await run();

      expect(lastChange(updates)?.state).toBe("in_review");
    });

    test("counts a CLAUDE.md that a command rewrote", async () => {
      const { run, updates } = setUp({
        preparation: WITH_CLAUDE_MD,
        changed: [
          [CONFIG_FILE, "CLAUDE.md"],
          [CONFIG_FILE, "CLAUDE.md"],
        ],
        onCommand: (command, disk) => {
          if (command === "bunx oxlint") disk.set("CLAUDE.md", "formatted\n");
        },
      });

      await run();

      expect(lastChange(updates)?.notice).toEqual({
        kind: "leftover",
        phase: "checks",
        paths: ["CLAUDE.md"],
        truncated: false,
      });
    });

    test("counts a CLAUDE.md that a command deleted", async () => {
      const { run, updates } = setUp({
        preparation: WITH_CLAUDE_MD,
        onCommand: (command, disk) => {
          if (command === "bun install") disk.delete("CLAUDE.md");
        },
      });

      await run();

      expect(lastChange(updates)?.notice).toEqual({
        kind: "leftover",
        phase: "setup",
        paths: ["CLAUDE.md"],
        truncated: false,
      });
    });

    test("counts a CLAUDE.md that a command rewrote next to the other files", async () => {
      const { run, updates } = setUp({
        preparation: WITH_CLAUDE_MD,
        changed: [["a.txt", CONFIG_FILE, "CLAUDE.md"]],
        onCommand: (command, disk) => {
          if (command === "bun install") disk.set("CLAUDE.md", "formatted\n");
        },
      });

      await run();

      expect(lastChange(updates)?.notice).toMatchObject({
        paths: ["a.txt", "CLAUDE.md"],
      });
    });

    test("counts a CLAUDE.md a command wrote when none was added", async () => {
      const { run, updates } = setUp({
        preparation: { ...WITH_CLAUDE_MD, approvalClaudeMd: false },
        changed: [[CONFIG_FILE, "CLAUDE.md"]],
      });

      await run();

      expect(lastChange(updates)?.notice).toMatchObject({
        kind: "leftover",
        paths: ["CLAUDE.md"],
      });
    });

    test("counts a CLAUDE.md a command wrote after the second run dropped it", async () => {
      const { run, updates } = setUp({
        preparation: WITH_CLAUDE_MD,
        sequences: { "bun test": [{ ok: false }, {}] },
        changed: [
          [CONFIG_FILE, "CLAUDE.md"],
          [CONFIG_FILE, "CLAUDE.md"],
        ],
      });

      await run();

      expect(lastChange(updates)?.notice).toEqual({
        kind: "leftover",
        phase: "checks",
        paths: ["CLAUDE.md"],
        truncated: false,
      });
    });
  });

  describe("a retry of a pull request that added the CLAUDE.md", () => {
    test("lists the tracked files of the synced head", async () => {
      const { run, calls } = setUp({ preparation: RETRY_ADDED });

      await run();

      expect(calls).toContain(`listPaths acme/web ${HEAD_SHA}`);
    });

    test("returns to approval when the synced head now has an instruction file", async () => {
      const { run, updates } = setUp({
        preparation: RETRY_ADDED,
        paths: ["README.md", "AGENTS.md"],
      });

      await run();

      expect(lastChange(updates)).toEqual({
        state: "awaiting_approval",
        version: 3,
        notice: { kind: "changed", paths: ["AGENTS.md"], truncated: false },
        verification: null,
        updatedAt: NOW,
      });
    });

    test("creates no worktree and publishes nothing then", async () => {
      const { run, calls, published } = setUp({
        preparation: RETRY_ADDED,
        paths: ["AGENTS.md"],
      });

      await run();

      expect([
        calls.some((call) => call.startsWith("createDetachedWorktree")),
        published,
      ]).toEqual([false, []]);
    });

    test("publishes the stored commit when no instruction file appeared", async () => {
      const { run, published } = setUp({
        preparation: RETRY_ADDED,
        paths: ["README.md"],
      });

      await run();

      expect(published[0]?.preparation.commitSha).toBe(COMMIT_SHA);
    });

    test("marks the preparation done when the config appeared, without listing the files", async () => {
      const { run, calls } = setUp({
        preparation: RETRY_ADDED,
        configAtHead: true,
      });

      await run();

      expect(calls.some((call) => call.startsWith("listPaths"))).toBe(false);
    });

    test.each<VerificationRecord["claudeMd"]>([
      { kind: "none" },
      { kind: "exists", path: "AGENTS.md" },
      { kind: "ignored" },
      { kind: "dropped" },
    ])("lists no files when the stored outcome is $kind", async (claudeMd) => {
      const { run, calls } = setUp({
        preparation: {
          ...RETRY_ADDED,
          verification: { ...ADDED_RECORD, claudeMd },
        },
        paths: ["AGENTS.md"],
      });

      await run();

      expect(calls.some((call) => call.startsWith("listPaths"))).toBe(false);
    });
  });

  describe("a retry the factory queued after a CI decision for a pull request that added the CLAUDE.md", () => {
    test("returns to approval when the synced head now has an instruction file", async () => {
      const { run, updates } = setUp({
        preparation: AUTOMATIC_RETRY_ADDED,
        paths: ["claude.md"],
      });

      await run();

      expect(lastChange(updates)?.notice).toEqual({
        kind: "changed",
        paths: ["claude.md"],
        truncated: false,
      });
    });

    test("lists the watched paths before the instruction file", async () => {
      const { run, updates } = setUp({
        preparation: AUTOMATIC_RETRY_ADDED,
        diff: ["web/package.json"],
        paths: ["AGENTS.md"],
      });

      await run();

      expect(lastChange(updates)?.notice).toEqual({
        kind: "changed",
        paths: ["web/package.json", "AGENTS.md"],
        truncated: false,
      });
    });

    test("publishes the stored commit when nothing changed", async () => {
      const { run, published } = setUp({
        preparation: AUTOMATIC_RETRY_ADDED,
        paths: ["README.md"],
      });

      await run();

      expect(published).toHaveLength(1);
    });
  });
});

describe("createVerifyPreparation without a setup", () => {
  test("looks for the left files only once, after the checks", async () => {
    const { run, calls } = setUp({
      preparation: { ...QUEUED, approval: { ...APPROVAL, setup: [] } },
    });

    await run();

    expect(calls.filter((call) => call.startsWith("changedPaths"))).toEqual([
      `changedPaths ${WORKTREE}`,
    ]);
  });
});
