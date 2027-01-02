import { afterEach, beforeEach, expect, test } from "bun:test";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import {
  createCiRepairsOf,
  createCurrentCiRepair,
} from "@/server/application/current-ci-repair";
import { createPullRequestCi } from "@/server/application/pull-request-ci";
import { createQueryBackoff } from "@/server/application/query-backoff";
import { createRepairFailedCi } from "@/server/application/repair-failed-ci";
import { TRAILER } from "@/server/application/run-work-item-context.test-support";
import { createRunWorld } from "@/server/application/run-world.test-support";
import { createToollessDepsForTest } from "@/server/application/toolless-judgement.test-support";
import type { HeadChecks } from "@/server/domain/commit-checks";
import { DEFAULT_FACTORY_SETTINGS } from "@/server/domain/factory-settings";
import { CI_DIAGNOSIS_FORMAT } from "@/server/infrastructure/agent/ci-diagnosis";
import type { AppDatabase } from "@/server/infrastructure/db/open-database";
import { createSqliteChangeRequestRepository } from "@/server/infrastructure/db/sqlite-change-request-repository";
import { createSqliteCiRepairStore } from "@/server/infrastructure/db/sqlite-ci-repair-store";
import { createSqliteRunRepository } from "@/server/infrastructure/db/sqlite-run-repository";
import { createSqliteWorkItemRepository } from "@/server/infrastructure/db/sqlite-work-item-repository";
import { openTestDatabase } from "@/server/infrastructure/db/test-database.test-support";
import {
  cloneDir,
  diverge,
  folder,
  FULL_NAME,
  gitOk,
  home,
  origin,
  put,
  USER,
  useScratch,
  workspace,
} from "@/server/infrastructure/git/git-workspace-merge.test-support";

// 連鎖: CI の失敗の記録 -> 原因の判断 -> 修正の依頼 -> 既定のブランチの取り込み -> 直し -> 検証 -> マージのコミットの push。
// git と保存先は本物で、GitHub とエージェントは偽にする。
// 既定のブランチの新しい変更と PR の変更は、どちらも単独では検査を通り、文字の上では衝突せず、合わせると検査が落ちる。

const T0 = new Date("2026-12-24T08:00:00.000Z");

// 今のテストが始めた実行。
let running: Promise<void> | undefined;

// 時間切れになったテストの実行も、終わるのを待ってから、フォルダと DB を片づける。
afterEach(async () => {
  await running?.catch(() => undefined);
  running = undefined;
});

useScratch();

let db: AppDatabase;

beforeEach(() => {
  db = openTestDatabase();
});

afterEach(() => {
  db.$client.close();
});

// 組み合わせで落ちる見本。
type Failure = {
  readonly history: Parameters<typeof diverge>[0];
  /** 作業のフォルダを検査し、落ちたときの出力を返す。通れば undefined。 */
  readonly check: (read: (path: string) => string) => string | undefined;
  /** 直すファイルと、直した中身。 */
  readonly fix: { readonly path: string; readonly content: string };
};

// `idleFirst` は、最初の頼みでは何も足さず、取り込みだけで直ったと答えるか。
function setUp({ history, check, fix }: Failure, idleFirst = false) {
  writeFileSync(
    join(home, ".gitconfig"),
    `[user]\n\tname = ${USER.name}\n\temail = ${USER.email}\n`,
  );
  const config = put(".afktory/config.json", "config");
  const commits = diverge({ ...history, base: [config, ...history.base] });
  createSqliteWorkItemRepository(db).add({
    id: "item-1",
    source: "ui",
    title: "Title",
    kind: "feature",
    description: "",
    productId: null,
    repository: FULL_NAME,
    status: "in_review",
    createdAt: T0,
    updatedAt: T0,
  });
  const runs = createSqliteRunRepository(db);
  runs.add({
    id: "run-1",
    workItemId: "item-1",
    attempt: 1,
    repository: FULL_NAME,
    repositoryId: "R_1",
    branch: "feature",
    startedAt: T0,
    extensionRepository: null,
    extensionSha: null,
  });
  runs.update("run-1", {
    result: "succeeded",
    startSha: commits.base,
    defaultBranch: "trunk",
    prNumber: 1,
    prUrl: "https://github.com/acme/blog/pull/1",
    pushedSha: commits.head,
    finishedAt: T0,
  });
  const ciRepairs = createSqliteCiRepairStore(db);
  ciRepairs.recordFailed({
    id: "repair-1",
    workItemId: "item-1",
    originRunId: "run-1",
    headSha: commits.head,
    at: T0,
  });

  const inOrigin = (...args: string[]) =>
    gitOk([`--git-dir=${origin}`, ...args]).trim();
  const checksOn = (cwd: string) =>
    check((path) => readFileSync(join(cwd, path), "utf8"));
  const seen = () => ({
    state: "open" as const,
    mergeable: "mergeable" as const,
    baseRefName: "trunk",
    headSha: inOrigin("rev-parse", "feature"),
    approved: false,
    autoMerge: false,
    ci: "finished" as const,
    ciFailed: true as const,
  });
  const headChecks = (): HeadChecks => ({
    state: "open",
    headSha: seen().headSha,
    checks: [
      {
        name: "check",
        outcome: "failure",
        job: { id: 11, runId: 5, startedAt: null, completedAt: null },
      },
    ],
    omitted: 0,
    rollupPending: false,
  });
  const ciJobs = {
    readHeadChecks: async () => ({ ok: true as const, value: headChecks() }),
    rerunFailedJobs: async () => ({ ok: true as const, value: true }),
  };
  const jobLogs = {
    readJobLog: async () => ({
      ok: true as const,
      value: { steps: [], text: "error: the check failed" },
    }),
  };
  const git = workspace();
  const errors: unknown[] = [];
  // 実行の前と、エージェントが直す前の、検査の結果。
  const outputs: (string | undefined)[] = [];
  const pushes: string[] = [];
  // エージェントに直させるときに、残っている答え。
  const repliesAtFix: (string | undefined)[] = [];
  const replies = () =>
    createSqliteChangeRequestRepository(db)
      .listStartedByWorkItem("item-1")
      .flatMap(({ entries }) => entries.map(({ reply }) => reply?.body));
  const prompts: string[] = [];

  const world = createRunWorld(db, {
    now: () => T0,
    originHead: commits.head,
    startSha: commits.base,
    repository: FULL_NAME,
    branch: "feature",
    git,
    replies: () => [
      { entry: 1, kind: "fix", body: `Answer after ${outputs.length} checks` },
    ],
    agent: (request) => {
      const asksWork = request.prompt.includes("<work-item-title-");
      if (asksWork) prompts.push(request.prompt);
      if (asksWork ? idleFirst : !request.prompt.includes("<check-output-")) {
        return undefined;
      }
      outputs.push(checksOn(request.cwd));
      repliesAtFix.push(...replies());
      writeFileSync(join(request.cwd, fix.path), fix.content);
      gitOk(["add", "--", fix.path], request.cwd);
      gitOk(
        ["commit", "--quiet", "--message", `fix: follow main\n\n${TRAILER}`],
        request.cwd,
      );
      return undefined;
    },
    deps: {
      dirs: { runs: join(folder, "runs") },
      ciJobs,
      jobLogs,
      githubBackoff: createQueryBackoff(),
      commands: {
        run: async (cwd) => {
          const output = checksOn(cwd);
          outputs.push(output);
          return { ok: output === undefined, output: output ?? "" };
        },
      },
      pullRequests: {
        addLabel: async () => ({ ok: true, detail: "" }),
        commentWithFiles: async () => ({ ok: true, detail: "" }),
        push: async ({ branch, sha }) => {
          gitOk([
            `--git-dir=${cloneDir()}`,
            "push",
            "--quiet",
            origin,
            `${sha}:refs/heads/${branch}`,
          ]);
          pushes.push(sha);
          return { ok: true, detail: "" };
        },
        create: async () => ({ ok: false, detail: "not used" }),
        findOpen: async () => undefined,
        rewriteBody: async ({ rewrite }) => {
          rewrite("body");
          return { ok: true, detail: "" };
        },
        state: async () => seen(),
      },
    },
  });

  const onError = (error: unknown) => {
    errors.push(error);
  };
  const ci = createPullRequestCi(() => T0.getTime());
  ci.set("run-1", commits.head, "finished", T0.getTime(), seen());
  const watcher = createRepairFailedCi({
    ...createToollessDepsForTest({
      workItems: createSqliteWorkItemRepository(db),
      settings: {
        get: () => ({ ...DEFAULT_FACTORY_SETTINGS, autoRun: true }),
      },
      clock: { now: () => T0 },
      agent: {
        run: async () => ({
          kind: "completed",
          sessionId: "session",
          durationMs: 1,
          rateLimit: null,
          totalCostUsd: 0.01,
          resultText: "",
          structuredOutput: {
            jobs: [{ number: 1, cause: "base_combination" }],
          },
        }),
      },
      logError: (_message, error) => {
        onError(error);
      },
    }),
    runs,
    currentRepair: createCurrentCiRepair({
      ciRepairsOf: createCiRepairsOf({ ciRepairs, onError }),
      runs,
      ci,
    }),
    ciRepairs,
    ci,
    conflicts: { has: () => false },
    conflictNeedsPerson: () => false,
    changeRequests: createSqliteChangeRequestRepository(db),
    reviewHold: () => "settled",
    factoryStops: () => [],
    ciJobs,
    jobLogs,
    pullRequests: {
      states: async () => ({
        states: new Map([[1, seen()]]),
        rateLimited: false,
      }),
    },
    git,
    gitTurn: (task) => task(),
    backoff: createQueryBackoff(),
    format: CI_DIAGNOSIS_FORMAT,
    ids: { generate: () => crypto.randomUUID() },
    log: () => {},
    onMayStart: () => {},
  });

  async function fixAndSettle() {
    await watcher.round(new AbortController().signal);
    await world.startNext();
    await world.settled();
    await watcher.round(new AbortController().signal);
  }

  return {
    ...commits,
    errors,
    outputs,
    pushes,
    prompts,
    inOrigin,
    repair: (): Promise<void> => {
      running = fixAndSettle();
      return running;
    },
    parents: () => inOrigin("log", "-1", "--format=%P", "feature"),
    fileOn: (branch: string, path: string) =>
      inOrigin("show", `${branch}:${path}`),
    reply: replies,
    repliesAtFix,
    state: () => {
      const [read] = ciRepairs.listByOrigin("run-1");
      return read?.kind === "repair"
        ? [read.repair.state, read.repair.cause]
        : [];
    },
  };
}

const MISSING_FIELD = "error TS2741: Property 'price' is missing in type";

// 既定のブランチが、必須の欄を足し、PR のテストの見本が、その欄を持たない(#652 の落ち方)。
const REQUIRED_FIELD: Failure = {
  history: {
    base: [put("src/item.ts", "export type Item = { id: string };\n")],
    head: [put("src/cart.test.ts", 'const ITEM: Item = { id: "1" };\n')],
    target: [
      put("src/item.ts", "export type Item = { id: string; price: number };\n"),
    ],
  },
  check: (read) =>
    read("src/item.ts").includes("price:") &&
    !read("src/cart.test.ts").includes("price:")
      ? MISSING_FIELD
      : undefined,
  fix: {
    path: "src/cart.test.ts",
    content: 'const ITEM: Item = { id: "1", price: 1 };\n',
  },
};

const OVER_LIMIT = "src/cart.ts: function is more complex than the limit";

// 既定のブランチが、複雑さの上限を足し、PR の関数が、それを超える(#695 の落ち方)。
const LOWER_LIMIT: Failure = {
  history: {
    base: [put("tools/limit.txt", "20\n")],
    head: [put("src/cart.ts", "if (a) b();\n".repeat(18))],
    target: [put("tools/limit.txt", "15\n")],
  },
  check: (read) =>
    read("src/cart.ts").split("if (").length - 1 >
    Number(read("tools/limit.txt"))
      ? OVER_LIMIT
      : undefined,
  fix: { path: "src/cart.ts", content: "if (a) b();\n".repeat(9) },
};

test.each<[string, Failure, string, string]>([
  [
    "a required field that the test data of the pull request lacks",
    REQUIRED_FIELD,
    MISSING_FIELD,
    "src/item.ts",
  ],
  [
    "a limit that a function of the pull request exceeds",
    LOWER_LIMIT,
    OVER_LIMIT,
    "tools/limit.txt",
  ],
])(
  "merges the default branch, which got %s, and pushes the fix",
  async (_name, failure, output, path) => {
    const world = setUp(failure);

    await world.repair();

    // 取り込んだ木で検査が落ちることを、直す前に手元で見られる。直した後は、同じ検査が通る。
    expect(world.outputs).toEqual([output, undefined]);
    expect(world.pushes).toHaveLength(1);
    expect(world.parents()).toBe(`${world.head} ${world.target}`);
    expect(`${world.fileOn("feature", failure.fix.path)}\n`).toBe(
      failure.fix.content,
    );
    // 既定のブランチの決まりは、変えない。
    expect(world.fileOn("feature", path)).toBe(world.fileOn("trunk", path));
    expect(world.state()).toEqual(["pushed", "base_combination"]);
    expect(world.errors).toEqual([]);
  },
);

test("answers anew when the checks fail after the merge was said to be enough", async () => {
  const world = setUp(REQUIRED_FIELD, true);

  await world.repair();

  expect(world.outputs).toEqual([MISSING_FIELD, MISSING_FIELD, undefined]);
  expect(world.pushes).toHaveLength(1);
  // 直しの途中で止まって再開しても、古い答えが残らないよう、直させる前に消す。
  expect(world.repliesAtFix).toEqual([undefined]);
  // 検査の前の答えは、コミットを足す前のものなので、残さない。
  expect(world.reply()).toEqual(["Answer after 3 checks"]);
});

test("asks to resolve the conflicts that the merge brings", async () => {
  const world = setUp({
    history: {
      base: [put("src/cart.ts", "one\n")],
      head: [put("src/cart.ts", "two\n")],
      target: [put("src/cart.ts", "three\n")],
    },
    check: (read) =>
      read("src/cart.ts").includes("<<<<<<<") ? "conflict marker" : undefined,
    fix: { path: "src/cart.ts", content: "two and three\n" },
  });

  await world.repair();

  expect(world.prompts[0]).toContain("一覧のすべての衝突を");
  expect(world.prompts[0]).toContain("組み合わせが原因とみています");
  expect(world.parents()).toBe(`${world.head} ${world.target}`);
  expect(world.state()).toEqual(["pushed", "base_combination"]);
});
