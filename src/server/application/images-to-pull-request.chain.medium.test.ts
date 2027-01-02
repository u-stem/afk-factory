import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { sql } from "drizzle-orm";

import {
  createRunWorld,
  PUSHED_COMMIT,
} from "@/server/application/run-world.test-support";
import type { AppDatabase } from "@/server/infrastructure/db/open-database";
import { createSqliteChangeRequestRepository } from "@/server/infrastructure/db/sqlite-change-request-repository";
import { createSqliteRunRepository } from "@/server/infrastructure/db/sqlite-run-repository";
import { createSqliteWorkItemImageRepository } from "@/server/infrastructure/db/sqlite-work-item-image-repository";
import { createSqliteWorkItemRepository } from "@/server/infrastructure/db/sqlite-work-item-repository";
import { openTestDatabase } from "@/server/infrastructure/db/test-database.test-support";
import { createRunImageFiles } from "@/server/infrastructure/run-image-files";

// 連鎖: 自分の Issue から来たタスクの画像 -> 修正の実行が書き出したファイル -> エージェントが返した PR の本文 -> 控えと GitHub の本文 -> 次の修正の実行。
// 保存先と画像のファイルは本物で、git と GitHub とエージェントは偽にする。
// ここで確かめるのは、2回続けた修正で、同じ画像が渡り、2回とも本文が置き換わり、画像の住所が載らないことである。
// 除いた後の控えと、GitHub の本文が食い違うと、2回目が、人の書き換えと取り違えて、文を残してしまう。

const AT = new Date("2026-12-26T09:00:00.000Z");
const START_SHA = "9".repeat(40);
const ORIGIN_HEAD = "a".repeat(40);
const RECORD =
  "<details>\n\n<summary>ファクトリーの記録</summary>\n\n古い記録\n\n</details>";
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]);
// 説明に書かれた住所と、描いた HTML から控えた住所は、形が違い、UUID だけが同じである。
const IN_DESCRIPTION =
  "https://github.com/user-attachments/assets/01234567-89ab-4cde-8f01-23456789abcd";
const SOURCE_URL =
  "https://private-user-images.githubusercontent.com/1/2-01234567-89ab-4cde-8f01-23456789abcd.png";

// 本物の実行の ID は UUID である。除く処理は、その形で見分けるので、偽の世界の ID(`run-new-1`)のパスは使えない。
const PATH_IN_REAL_RUN =
  "/data/runs/01a2afe9-8f04-760a-bf67-019af4430f31/images/image-1.png";

let db: AppDatabase;
let folder: string;

beforeEach(() => {
  db = openTestDatabase();
  folder = mkdtempSync(join(tmpdir(), "afk-images-"));
});

afterEach(() => {
  db.$client.close();
  rmSync(folder, { recursive: true, force: true });
});

function addOrigin() {
  createSqliteWorkItemRepository(db).add({
    id: "origin",
    title: "Origin",
    kind: "feature",
    description: `Look at ![shot](${IN_DESCRIPTION})`,
    productId: null,
    repository: "acme/blog",
    source: "ui",
    status: "in_review",
    createdAt: AT,
    updatedAt: AT,
  });
  db.run(
    sql`INSERT INTO work_item_images (id, work_item_id, position, media_type, byte_size, created_at, source_url, data) VALUES ('image', 'origin', 0, 'image/png', ${PNG.byteLength}, 0, ${SOURCE_URL}, ${PNG})`,
  );
  db.run(
    sql`INSERT INTO work_item_image_failures (work_item_id, reason, count) VALUES ('origin', 'too_large', 1)`,
  );
  const runs = createSqliteRunRepository(db);
  runs.add({
    id: "run-origin",
    workItemId: "origin",
    attempt: 1,
    repository: "acme/blog",
    repositoryId: "R_1",
    branch: "feature/origin",
    startedAt: new Date(AT.getTime() - 1000),
    extensionRepository: null,
    extensionSha: null,
  });
  runs.update("run-origin", {
    result: "succeeded",
    startSha: START_SHA,
    defaultBranch: "main",
    prNumber: 1,
    prUrl: "https://github.com/acme/blog/pull/1",
    prBody: "First text",
    pushedSha: ORIGIN_HEAD,
    finishedAt: AT,
  });
}

function setUp() {
  addOrigin();
  const runsDir = join(folder, "runs");
  const pullRequest = { head: ORIGIN_HEAD, body: `First text\n\n${RECORD}` };
  let now = AT.getTime();
  let revision = 0;
  // 作業の起動ごとの、頼みと、その時に、頼みに書かれたパスから読めた中身。
  const launches: { path: string; prompt: string; data: Uint8Array }[] = [];
  const world = createRunWorld(db, {
    now: () => new Date((now += 1000)),
    originHead: ORIGIN_HEAD,
    startSha: START_SHA,
    repository: "acme/blog",
    branch: "feature/origin",
    commits: true,
    agent: (request) => {
      if (request.denyToolCalls !== true) {
        const path = request.prompt.match(/- 画像1: (\S+?\.png)/)?.[1] ?? "";
        launches.push({
          path,
          prompt: request.prompt,
          data: new Uint8Array(readFileSync(path)),
        });
        return undefined;
      }
      revision += 1;
      const prBody = `Text ${revision}\n\n![shot](${revision === 1 ? IN_DESCRIPTION : SOURCE_URL})\n\nSee ${PATH_IN_REAL_RUN}`;
      const answer = {
        replies: [{ entry: 1, kind: "fix", body: "Done." }],
        prBody,
      };
      return {
        resultText: ["```json", JSON.stringify(answer), "```"].join("\n"),
      };
    },
    deps: {
      dirs: { runs: runsDir },
      images: createSqliteWorkItemImageRepository(db),
      imageFiles: createRunImageFiles(),
      pullRequests: {
        addLabel: async () => ({ ok: true, detail: "" }),
        commentWithFiles: async () => ({ ok: true, detail: "" }),
        push: async ({ sha }) => {
          pullRequest.head = sha;
          return { ok: true, detail: "" };
        },
        create: async () => ({ ok: false, detail: "not used" }),
        findOpen: async () => undefined,
        rewriteBody: async ({ rewrite }) => {
          pullRequest.body = rewrite(pullRequest.body);
          return { ok: true, detail: "" };
        },
        state: async () => ({
          state: "open",
          mergeable: "mergeable",
          baseRefName: "main",
          headSha: pullRequest.head,
          approved: false,
          autoMerge: false,
        }),
      },
    },
  });
  let requests = 0;
  // 修正を1回頼み、実行が終わるまで流す。
  const revise = async () => {
    requests += 1;
    createSqliteChangeRequestRepository(db).add({
      id: `request-${requests}`,
      workItemId: "origin",
      originRunId: "run-origin",
      requestedAt: new Date(now),
      entries: [
        {
          id: `entry-${requests}`,
          kind: "screen",
          body: "Rename it",
          github: null,
        },
      ],
    });
    await world.startNext();
    await world.settled();
  };
  return { revise, launches, pullRequest, runsDir };
}

const failureDetails = () =>
  db.values(
    sql`SELECT result, failure_detail FROM runs WHERE id != 'run-origin' ORDER BY attempt`,
  );

describe("the images of an item from an Issue, over two revisions in a row", () => {
  test("reach the agent of both revisions with the same bytes, and are gone afterwards", async () => {
    const world = setUp();

    await world.revise();
    await world.revise();

    expect(world.launches.map(({ data }) => data)).toEqual([PNG, PNG]);
    expect(
      world.launches.map(({ path }) => [
        path.startsWith(`${world.runsDir}/`),
        existsSync(path),
      ]),
    ).toEqual([
      [true, false],
      [true, false],
    ]);
  });

  test("come with the address of the Issue and the number that is missing", async () => {
    const world = setUp();

    await world.revise();

    expect(world.launches[0]?.prompt).toContain(
      `（Issue での住所: ${SOURCE_URL}）`,
    );
    expect(world.launches[0]?.prompt).toContain(
      "渡せなかった画像が1枚あります。理由と枚数: 大きすぎる1。",
    );
  });

  test("leave no reference in the body, and do not stop the next revision from replacing it", async () => {
    const world = setUp();

    await world.revise();
    const first = world.pullRequest.body;
    await world.revise();

    expect([first, world.pullRequest.body]).toEqual([
      expect.stringMatching(/^Text 1\s/),
      expect.stringMatching(/^Text 2\s/),
    ]);
    expect(first + world.pullRequest.body).not.toMatch(
      /user-attachments|private-user-images|images\/image-1|!\[/,
    );
    expect(failureDetails()).toEqual([
      ["succeeded", null],
      ["succeeded", null],
    ]);
    expect(world.pullRequest.head).toBe(PUSHED_COMMIT);
  });

  test("keep the text that a person wrote, with the image in it", async () => {
    const world = setUp();
    await world.revise();
    const byPerson = `By a person ![shot](${IN_DESCRIPTION})`;
    world.pullRequest.body = `${byPerson}\n\n${RECORD}`;

    await world.revise();

    expect(world.pullRequest.body).toStartWith(`${byPerson}\n\n<details>`);
  });
});
