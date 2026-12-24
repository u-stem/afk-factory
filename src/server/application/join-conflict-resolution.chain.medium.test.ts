import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

import { sql } from "drizzle-orm";

import type { EntryReplyDraft } from "@/server/application/ports/entry-replies";
import { createPullRequestCi } from "@/server/application/pull-request-ci";
import { createPullRequestConflicts } from "@/server/application/pull-request-conflicts";
import { answerAllWith } from "@/server/application/pull-request-states.test-support";
import { createQueryBackoff } from "@/server/application/query-backoff";
import { createQueueAutoConflictResolution } from "@/server/application/queue-auto-conflict-resolution";
import { createRunControl } from "@/server/application/run-control";
import { TRAILER } from "@/server/application/run-work-item-context.test-support";
import { createRunWorld } from "@/server/application/run-world.test-support";
import { createSyncPullRequests } from "@/server/application/sync-pull-requests";
import { DEFAULT_FACTORY_SETTINGS } from "@/server/domain/factory-settings";
import type { AppDatabase } from "@/server/infrastructure/db/open-database";
import { createSqliteChangeRequestRepository } from "@/server/infrastructure/db/sqlite-change-request-repository";
import { createSqliteRunRepository } from "@/server/infrastructure/db/sqlite-run-repository";
import { createSqliteWorkItemRepository } from "@/server/infrastructure/db/sqlite-work-item-repository";
import { openTestDatabase } from "@/server/infrastructure/db/test-database.test-support";
import {
  cloneDir,
  diverge,
  EDIT_LEFT,
  EDIT_RIGHT,
  folder,
  FULL_NAME,
  gitOk,
  home,
  origin,
  put,
  TEXT,
  USER,
  useScratch,
  workspace,
} from "@/server/infrastructure/git/git-workspace-merge.test-support";
import { useSnapshots } from "@/server/infrastructure/git/test-git.test-support";

// 連鎖: 衝突している PR への依頼 -> 着手 -> 既定のブランチの取り込み -> エージェントの直し -> push -> 次の PR の取り込み。
// git と保存先は本物で、GitHub とエージェントは偽にする。GitHub は、PR の先頭が動くまで「衝突している」と答える。
// 偽のエージェントは、作業のフォルダで a.txt を書き直してコミットする。

const T0 = new Date("2026-12-23T08:00:00.000Z");
const SOLVED = "1\nboth\n3\n";

// 今のテストが始めた実行。時間切れのテストの実行が終わるのを待ってから、フォルダと DB を片づける(clean-merge-push の連鎖と同じ)。
let working: Promise<void> | undefined;

afterEach(async () => {
  await working?.catch(() => undefined);
  working = undefined;
});

useScratch();

const histories = useSnapshots<ReturnType<typeof diverge>>();

let db: AppDatabase;

beforeEach(() => {
  db = openTestDatabase();
});

afterEach(() => {
  db.$client.close();
});

type Conflict = "text" | "binary" | "busy";

const manifest = (...names: string[]) =>
  JSON.stringify({
    dependencies: Object.fromEntries(names.map((name) => [name, "^1"])),
  });

// `busy` の履歴の、分かれた後に既定のブランチだけが変えたもの。
const THEIRS = [
  put("package.json", manifest("theirs")),
  put("drizzle/0001_theirs.sql", "select 1;\n"),
  put("src/theirs.test.ts", 'test("theirs, rewritten", () => {});\n'),
  put("src/theirs-new.test.ts", 'test.skip("theirs", () => {});\n'),
];

// `busy` の履歴で、頼まれた直しとして、エージェントが書くもの。
const OURS: Readonly<Record<string, string>> = {
  "package.json": manifest("theirs", "ours"),
  "drizzle/0002_ours.sql": "select 2;\n",
  "src/ours.test.ts": 'test.skip("ours, rewritten", () => {});\n',
};

// `text` は、エージェントが解消できる衝突。`binary` は、解消できない種類の衝突も含む。
// `busy` は、`text` に、既定のブランチだけが変えたテスト、依存、マイグレーションを足したもの。
function conflicting(kind: Conflict): ReturnType<typeof diverge> {
  const restored = histories.restore(kind, folder);
  if (restored !== undefined) return restored;
  const busy = kind === "busy";
  const image = (byte: number) =>
    kind === "binary" ? [put("logo.bin", new Uint8Array([0, byte, 0]))] : [];
  const history = diverge({
    base: [
      put(".afk-factory/config.json", "config"),
      put("a.txt", TEXT),
      ...image(1),
      ...(busy
        ? [
            put("package.json", manifest()),
            put("src/ours.test.ts", 'test("ours", () => {});\n'),
            put("src/theirs.test.ts", 'test("theirs", () => {});\n'),
          ]
        : []),
    ],
    head: [EDIT_LEFT, ...image(2)],
    target: [EDIT_RIGHT, ...image(3), ...(busy ? THEIRS : [])],
  });
  histories.take(kind, folder, ["origin.git"], history);
  return history;
}

type Options = {
  readonly conflict?: Conflict;
  readonly autoRun?: boolean;
  /** エージェントの、依頼への答えの種別。省くと、直した。 */
  readonly reply?: EntryReplyDraft["kind"];
  /** 衝突の解消のほかに、エージェントが書くファイル。省くと、ない。 */
  readonly work?: Readonly<Record<string, string>>;
  /** エージェントが作業している間に、人が PR を承認したか。省くと、承認しない。 */
  readonly approvedDuringWork?: boolean;
};

function setUp(options: Options = {}) {
  writeFileSync(
    join(home, ".gitconfig"),
    `[user]\n\tname = ${USER.name}\n\temail = ${USER.email}\n`,
  );
  const history = conflicting(options.conflict ?? "text");
  const settings = {
    ...DEFAULT_FACTORY_SETTINGS,
    autoRun: options.autoRun ?? true,
    pullRequestReview: true,
    reviewFindingFix: true,
  };
  const runs = createSqliteRunRepository(db);
  const workItems = createSqliteWorkItemRepository(db);
  const changeRequests = createSqliteChangeRequestRepository(db);
  const conflicts = createPullRequestConflicts();
  workItems.add({
    id: "origin",
    title: "Origin",
    kind: "feature",
    description: "",
    productId: null,
    repository: FULL_NAME,
    source: "ui",
    status: "in_review",
    createdAt: T0,
    updatedAt: T0,
  });
  runs.add({
    id: "run-origin",
    workItemId: "origin",
    attempt: 1,
    repository: FULL_NAME,
    repositoryId: "R_1",
    branch: "feature",
    startedAt: T0,
    extensionRepository: null,
    extensionSha: null,
  });
  runs.update("run-origin", {
    result: "succeeded",
    startSha: history.base,
    defaultBranch: "trunk",
    prNumber: 1,
    prUrl: "https://github.com/acme/blog/pull/1",
    pushedSha: history.head,
    finishedAt: T0,
  });
  const inOrigin = (...args: string[]) =>
    gitOk([`--git-dir=${origin}`, ...args]).trim();
  const pushes: string[] = [];
  // 書き換えた後の、PR の本文。
  const bodies: string[] = [];
  let approved = false;
  const status = () => {
    const headSha = inOrigin("rev-parse", "feature");
    // 取り込んだ先頭だけが、衝突していない。
    const parents = inOrigin("log", "-1", "--format=%P", "feature");
    return {
      state: "open" as const,
      mergeable: parents.includes(history.target)
        ? ("mergeable" as const)
        : ("conflicting" as const),
      baseRefName: "trunk",
      headSha,
      approved,
      autoMerge: false,
    };
  };
  const world = createRunWorld(db, {
    now: () => T0,
    originHead: history.head,
    startSha: history.base,
    repository: FULL_NAME,
    branch: "feature",
    settings,
    git: workspace(),
    replies: (count) =>
      Array.from({ length: count }, (_, index) => ({
        entry: index + 1,
        kind: options.reply ?? "fix",
        body: "Done.",
      })),
    agent: (request) => {
      // 答えを頼む起動は、既定の答えにする。
      if (request.denyToolCalls === true) return undefined;
      approved = options.approvedDuringWork ?? false;
      const written = { ...options.work, "a.txt": SOLVED };
      for (const [path, content] of Object.entries(written)) {
        mkdirSync(dirname(join(request.cwd, path)), { recursive: true });
        writeFileSync(join(request.cwd, path), content);
      }
      gitOk(["add", "--all"], request.cwd);
      gitOk(
        ["commit", "--quiet", "--all", "--message", `fix: solve\n\n${TRAILER}`],
        request.cwd,
      );
      return {};
    },
    deps: {
      dirs: { runs: join(folder, "runs") },
      pullRequestConflicts: conflicts,
      pullRequests: {
        addLabel: async () => ({ ok: true, detail: "" }),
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
          bodies.push(rewrite("body"));
          return { ok: true, detail: "" };
        },
        state: async () => status(),
      },
    },
  });
  // GitHub の PR の状態を取り込み、衝突していれば、自動の解消を並べる。
  const sync = () =>
    createSyncPullRequests({
      recordCi: () => {},
      backoff: createQueryBackoff(),
      finishReviews: () => undefined,
      runs,
      control: createRunControl(),
      workItems,
      configs: { forget: () => undefined },
      blocks: { clearConfig: () => undefined },
      onMayStart: () => undefined,
      conflicts,
      ci: createPullRequestCi(() => 0),
      autoResolution: createQueueAutoConflictResolution({
        workItems,
        runs,
        changeRequests,
        settings: { get: () => settings },
        conflicts,
        reviewHold: () => false,
        clock: { now: () => T0 },
        idGenerator: { generate: () => crypto.randomUUID() },
        onMayStart: () => undefined,
      }),
      pullRequests: { states: answerAllWith(status()) },
      git: {
        pullRequestCommits: async () => ({ ok: true, commits: [] }),
        removeWorktree: async () => undefined,
      },
      gitTurn: (task) => task(),
      cleanups: { schedule: () => undefined },
      clock: { now: () => T0 },
      dirs: { runs: join(folder, "runs") },
      log: () => undefined,
      onError: (error) => {
        throw error;
      },
    })();
  // 依頼を並べ、着手から実行の終わりまで流し、次の PR の取り込みを1回流す。
  async function askAndSettle(kind: "screen" | "review_finding") {
    db.run(
      sql`INSERT INTO change_requests (id, work_item_id, origin_run_id, requested_at) VALUES ('request', 'origin', 'run-origin', ${T0.getTime()})`,
    );
    db.run(
      sql`INSERT INTO change_request_entries (id, change_request_id, position, kind, body) VALUES ('entry', 'request', 0, ${kind}, 'Rename it')`,
    );
    if (kind === "review_finding") {
      db.run(
        sql`INSERT INTO review_finding_handoffs (entry_id, finding_index, reviewed_head_sha, label, title) VALUES ('entry', 0, ${history.head}, 'must', 'Rename')`,
      );
    }
    await world.startNext();
    await world.settled();
    await sync();
  }
  return {
    ...history,
    inOrigin,
    pushes,
    bodies,
    ask: (kind: "screen" | "review_finding") => {
      working = askAndSettle(kind);
      return working;
    },
  };
}

function outcomes(): unknown {
  return db.values(
    sql`SELECT result, failure_kind, failure_detail FROM runs WHERE id != 'run-origin' ORDER BY attempt`,
  );
}

// 修正の実行が残した、危険度の段階、その理由、変更の要約の印。
function assessments(): unknown {
  return db.values(
    sql`SELECT risk_tier, risk_reasons, json_extract(change_summary, '$.flags') FROM runs WHERE id != 'run-origin' ORDER BY attempt`,
  );
}

// 作業項目への依頼の中身。並んでいるものと、実行を始めたもの。
function entries(): unknown {
  return db.values(
    sql`SELECT e.kind, r.run_id IS NULL FROM change_request_entries e JOIN change_requests r ON r.id = e.change_request_id ORDER BY e.rowid`,
  );
}

function reasons(): unknown {
  return db.values(
    sql`SELECT reason FROM work_item_status_changes WHERE to_status = 'in_review' ORDER BY id`,
  );
}

const SUCCEEDED = ["succeeded", null, expect.anything()];

describe("a request for a pull request that conflicts with the default branch", () => {
  describe.each(["screen", "review_finding"] as const)(
    "with an entry of the kind %s",
    (kind) => {
      test("ends in one run and one push, and the next sync queues nothing", async () => {
        const world = setUp();

        await world.ask(kind);

        expect([outcomes(), world.pushes.length, entries()]).toEqual([
          [SUCCEEDED],
          1,
          [[kind, 0]],
        ]);
      });

      test("pushes one merge of the head and the default branch, with the work of the agent", async () => {
        const world = setUp();

        await world.ask(kind);

        expect([
          world.inOrigin("log", "-1", "--format=%P", "feature"),
          `${world.inOrigin("show", "feature:a.txt")}\n`,
          reasons(),
        ]).toEqual([`${world.head} ${world.target}`, SOLVED, [["pr_updated"]]]);
      });
    },
  );

  test("ends a question as answered, although the run pushed the resolution", async () => {
    const world = setUp({ reply: "answer" });

    await world.ask("screen");

    expect([outcomes(), world.pushes.length, entries(), reasons()]).toEqual([
      [SUCCEEDED],
      1,
      [["screen", 0]],
      [["request_answered"]],
    ]);
  });

  test("keeps the declined findings and pushes nothing when a person approves during the work", async () => {
    const world = setUp({ reply: "decline", approvedDuringWork: true });

    await world.ask("review_finding");

    expect([
      db.values(
        sql`SELECT result, failure_kind FROM runs WHERE id != 'run-origin'`,
      ),
      world.pushes,
      reasons(),
    ]).toEqual([[["succeeded", null]], [], [["request_declined"]]]);
  });

  describe("when the default branch changed tests, dependencies and migrations too", () => {
    test("checks what the requested fix changed, and leaves out what only came with the merge", async () => {
      const world = setUp({ conflict: "busy", work: OURS });

      await world.ask("screen");

      const body = world.bodies[0] ?? "";
      expect([
        body.includes("危険度: 高（"),
        body.includes(
          "既存のテストのファイルの行を書き換えたか消した: `src/ours.test.ts`\n",
        ),
        body.includes("#### 足した依存\n\n- `ours`: npm のレジストリにない\n"),
        body.includes("`drizzle/0002_ours.sql`"),
        body.includes("theirs"),
      ]).toEqual([true, true, true, true, false]);
    });

    test("records the tier and the flags of the requested fix", async () => {
      const world = setUp({ conflict: "busy", work: OURS });

      await world.ask("screen");

      expect(assessments()).toEqual([
        [
          "high",
          JSON.stringify(["test_skipped", "dependencies", "migrations"]),
          JSON.stringify([
            { kind: "test_changed", count: 1 },
            { kind: "test_skipped", count: 1 },
            { kind: "dependencies", count: 1 },
            { kind: "migrations", count: 1 },
          ]),
        ],
      ]);
    });

    test("flags nothing when the fix only resolved the conflict", async () => {
      const world = setUp({ conflict: "busy" });

      await world.ask("screen");

      expect([
        assessments(),
        world.bodies[0]?.includes("#### 人の確認が要る変更\n\n- なし\n"),
        world.bodies[0]?.includes("theirs"),
      ]).toEqual([[["low", "[]", "[]"]], true, false]);
    });
  });

  test("fixes only the request when the conflict cannot be resolved, and leaves the conflict to the next sync", async () => {
    const world = setUp({ conflict: "binary" });

    await world.ask("screen");

    expect([
      outcomes(),
      world.inOrigin("log", "-1", "--format=%P", "feature"),
      entries(),
    ]).toEqual([
      [SUCCEEDED],
      world.head,
      [
        ["screen", 0],
        ["auto_conflict", 1],
      ],
    ]);
  });

  test("fixes only the request while auto run is off", async () => {
    const world = setUp({ autoRun: false });

    await world.ask("screen");

    expect([
      outcomes(),
      world.inOrigin("log", "-1", "--format=%P", "feature"),
      entries(),
    ]).toEqual([[SUCCEEDED], world.head, [["screen", 0]]]);
  });
});
