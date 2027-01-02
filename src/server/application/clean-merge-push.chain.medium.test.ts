import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { writeFileSync } from "node:fs";
import { join } from "node:path";

import { sql } from "drizzle-orm";

import type { PullRequestMergeable } from "@/server/application/ports/pull-request-host";
import { queueEntry } from "@/server/application/queue-change-request";
import { createRunWorld } from "@/server/application/run-world.test-support";
import {
  AUTO_CONFLICT_ENTRY_BODY,
  CLEAN_MERGE_REPLY_BODY,
  CONFLICT_ENTRY_BODY,
  CONFLICT_GONE_REPLY_BODY,
  CONFLICT_UNCONFIRMED_REPLY_BODY,
} from "@/server/domain/change-request";
import type { AppDatabase } from "@/server/infrastructure/db/open-database";
import { createSqliteChangeRequestRepository } from "@/server/infrastructure/db/sqlite-change-request-repository";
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
  MANY_LINES,
  move,
  origin,
  put,
  USER,
  useScratch,
  workspace,
} from "@/server/infrastructure/git/git-workspace-merge.test-support";
import { useSnapshots } from "@/server/infrastructure/git/test-git.test-support";

// 連鎖: 衝突の解消の依頼 -> 既定のブランチの取り込み -> 検証 -> 取り込みのマージのコミットの push -> もう一度の依頼。
// git は本物で、GitHub とエージェントは偽にする。GitHub は、既定で「衝突している」と答え続ける。
// 既定のブランチがファイルを移し、PR が移る前の場所のファイルを直した履歴を使う。git は移動を追うので、手元では衝突しない。

const T0 = new Date("2026-12-23T08:00:00.000Z");
const EDITED = MANY_LINES.replace("line 3\n", "line 3, edited\n");

// 今のテストが始めた、依頼と実行。
let resolving: Promise<void> | undefined;

// 時間切れになったテストの実行は、止まらずに動き続ける。終わるのを待ってから、フォルダと DB を片づける。
// 待たないと、閉じた DB に触れた例外が、次のテストの失敗になり、残りのテストが続けて落ちる。
// `afterEach` は付けた順に動くので、フォルダを消す `useScratch` より先に付ける。
afterEach(async () => {
  // 実行の失敗は、`resolve` を待つテストが受け取る。
  await resolving?.catch(() => undefined);
  resolving = undefined;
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

type ConflictKind = "conflict" | "auto_conflict";

// 履歴はどのテストでも同じなので、1回だけ作り、2回目からは origin の写しを置く。
function movedHistory(): ReturnType<typeof diverge> {
  const restored = histories.restore("moved", folder);
  if (restored !== undefined) return restored;
  const history = diverge({
    base: [
      put(".afktory/config.json", "config"),
      put("docs/guide/data.md", MANY_LINES),
    ],
    head: [put("docs/guide/data.md", EDITED)],
    target: [move("docs/guide", "docs/reference")],
  });
  histories.take("moved", folder, ["origin.git"], history);
  return history;
}

function setUp(mergeable: PullRequestMergeable = "conflicting") {
  writeFileSync(
    join(home, ".gitconfig"),
    `[user]\n\tname = ${USER.name}\n\temail = ${USER.email}\n`,
  );
  const history = movedHistory();
  const runs = createSqliteRunRepository(db);
  createSqliteWorkItemRepository(db).add({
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
  const head = () => inOrigin("rev-parse", "feature");
  const pushes: string[] = [];
  const launches: string[] = [];
  const checked: string[] = [];
  const world = createRunWorld(db, {
    now: () => T0,
    originHead: history.head,
    startSha: history.base,
    repository: FULL_NAME,
    branch: "feature",
    git: workspace(),
    agent: (request) => {
      launches.push(request.prompt);
      return undefined;
    },
    deps: {
      dirs: { runs: join(folder, "runs") },
      commands: {
        run: async (cwd, command) => {
          checked.push(`${command} ${gitOk(["rev-parse", "HEAD^2"], cwd)}`);
          return { ok: true, output: "" };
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
        state: async () => ({
          state: "open",
          mergeable,
          baseRefName: "trunk",
          headSha: head(),
          approved: false,
          autoMerge: false,
        }),
      },
    },
  });
  // 衝突の解消を頼み、その実行が終わるのを待つ。
  async function requestAndSettle(kind: ConflictKind) {
    queueEntry(
      {
        changeRequests: createSqliteChangeRequestRepository(db),
        runs,
        idGenerator: { generate: () => crypto.randomUUID() },
        clock: { now: () => T0 },
        onMayStart: () => undefined,
      },
      "origin",
      "run-origin",
      {
        id: crypto.randomUUID(),
        kind,
        github: null,
        body:
          kind === "conflict" ? CONFLICT_ENTRY_BODY : AUTO_CONFLICT_ENTRY_BODY,
      },
      { carryOver: false },
    );
    await world.startNext();
    await world.settled();
  }
  function resolve(kind: ConflictKind): Promise<void> {
    resolving = requestAndSettle(kind);
    return resolving;
  }
  return { ...history, resolve, inOrigin, pushes, launches, checked };
}

function outcomes(): unknown {
  return db.values(
    sql`SELECT result, failure_kind FROM runs WHERE id != 'run-origin' ORDER BY attempt`,
  );
}

function replies(): unknown {
  return db.values(
    sql`SELECT reply_kind, reply_body FROM change_request_entries ORDER BY rowid`,
  );
}

describe("a pull request that only GitHub calls conflicting", () => {
  describe.each(["conflict", "auto_conflict"] as const)(
    "for the request %s",
    (kind) => {
      test("pushes the merge of the head and the tip of the default branch", async () => {
        const world = setUp();

        await world.resolve(kind);

        expect([
          outcomes(),
          world.inOrigin("log", "-1", "--format=%P", "feature"),
        ]).toEqual([[["succeeded", null]], `${world.head} ${world.target}`]);
      });

      test("does not start the agent", async () => {
        const world = setUp();

        await world.resolve(kind);

        expect(world.launches).toEqual([]);
      });

      test("replies that it merged the default branch and pushed", async () => {
        const world = setUp();

        await world.resolve(kind);

        expect(replies()).toEqual([["fix", CLEAN_MERGE_REPLY_BODY]]);
      });
    },
  );

  test("carries the edit of the pull request to the place where the file moved", async () => {
    const world = setUp();

    await world.resolve("conflict");

    expect([
      world.inOrigin("ls-tree", "-r", "--name-only", "feature", "docs"),
      `${world.inOrigin("show", "feature:docs/reference/data.md")}\n`,
    ]).toEqual(["docs/reference/data.md", EDITED]);
  });

  test("runs the checks on the merged tree before the push", async () => {
    const world = setUp();

    await world.resolve("conflict");

    expect(world.checked).toEqual([`bun test ${world.target}\n`]);
  });

  describe("after the merge was pushed", () => {
    let world: ReturnType<typeof setUp>;

    beforeEach(async () => {
      world = setUp();
      await world.resolve("conflict");
    });

    test("does not push again for another request, even when GitHub still says that it conflicts", async () => {
      await world.resolve("conflict");

      expect([world.pushes.length, outcomes(), replies()]).toEqual([
        1,
        [
          ["succeeded", null],
          ["succeeded", null],
        ],
        [
          ["fix", CLEAN_MERGE_REPLY_BODY],
          ["answer", CONFLICT_GONE_REPLY_BODY],
        ],
      ]);
    });
  });
});

describe("a pull request that GitHub does not keep calling conflicting", () => {
  test.each([
    ["mergeable", CONFLICT_GONE_REPLY_BODY],
    ["unknown", CONFLICT_UNCONFIRMED_REPLY_BODY],
  ] as const)(
    "pushes nothing, and says what it knows, when GitHub answers %s",
    async (mergeable, body) => {
      const world = setUp(mergeable);

      await world.resolve("conflict");

      expect([world.pushes, replies()]).toEqual([[], [["answer", body]]]);
    },
  );
});
