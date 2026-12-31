import { describe, expect, test } from "bun:test";

import {
  cli,
  detail,
  factory,
  json,
  leftoverIssue,
  product,
  run,
  summary,
} from "@/cli/fakes.test-support";

// サーバーが返す文字列は、信頼しない。どの欄に、端末を書き換える文字が入っても、出力に残らないことを確かめる。
// 敵意のある文字を足した応答と、足さない応答で、出力が同じになることを見る。欄ごとの決まりではなく、出力全体を見るので、
// 新しい欄を出すときに洗い忘れると、ここで見つかる。

// 端末の制御や、文字の並びの偽装に使える文字。改行、タブ、結合に使う U+200C と U+200D は、出力に残ってよい。
const UNSAFE = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\u{3164}\u{180e}]/gu;
const ALLOWED = new Set(["\n", "\t", "\u{200c}", "\u{200d}"]);

// 洗えていなければ、出力に残る並び。
const HOSTILE = "\u001b\u0007\u{202e}\u{2028}\u{200b}\u007f\u009b\u{3164}";

// 取りうる値が決まっている欄。ここに書いた鍵の値には、手を加えない。
const FIXED = new Set([
  "kind",
  "status",
  "source",
  "phase",
  "result",
  "failureKind",
  "pauseReason",
  "startBlocker",
  "idleReason",
  "code",
  "reason",
  "closeReason",
  "mode",
  "command",
]);

// タスクを引くのに、サーバーに送り返す識別子の欄。サーバーが作る UUID なので、敵意のある文字は入らない。
// 洗った値と洗う前の値が食い違うと、引けなくなるので、引くコマンドの試験では、手を加えない。
const IDENTIFIERS = new Set(["id", "productId", "workItemId"]);

// 値が決まっていない文字列に、敵意のある並びを足す。形は変えない。
function hostile(value: unknown, withIds = true, key = ""): unknown {
  if (typeof value === "string") {
    const kept =
      FIXED.has(key) ||
      (!withIds && IDENTIFIERS.has(key)) ||
      /^\d{4}-\d\d-\d\dT/.test(value);
    return kept ? value : `${value}${HOSTILE}`;
  }
  if (Array.isArray(value)) {
    return value.map((item) => hostile(item, withIds, key));
  }
  if (typeof value === "object" && value !== null) {
    return Object.fromEntries(
      Object.entries(value).map(([name, entry]) => [
        name,
        hostile(entry, withIds, name),
      ]),
    );
  }
  return value;
}

function unsafeCharsIn(text: string): string[] {
  return Array.from(text.matchAll(UNSAFE), (match) => match[0]).filter(
    (char) => !ALLOWED.has(char),
  );
}

const STORE = product({
  id: "p-store",
  name: "ストア",
  repositories: ["acme/store-web", "acme/store-api"],
});
const ITEM = detail({
  id: "0192ce07-0000-7000-8000-000000000001",
  number: 16,
  title: "ログイン",
  description: "説明\n実行 (9)\n",
  status: "in_review",
  productId: "p-store",
  repository: "acme/store-web",
  source: "mcp",
});
const RUNS = [
  run({
    attempt: 1,
    result: "succeeded",
    prNumber: 12,
    prUrl: "https://github.com/acme/store-web/pull/12",
    sessionId: "session-1",
  }),
];
const LIST = {
  items: [
    summary({
      id: "0192ce07-0000-7000-8000-000000000001",
      number: 16,
      title: "ログイン",
      productId: "p-store",
      status: "in_review",
      run: {
        phase: "publishing",
        fixCount: 0,
        result: "succeeded",
        failureKind: null,
        limitStop: null,
        startedAt: "2026-12-07T03:00:00.000Z",
        prNumber: 12,
        prUrl: "https://github.com/acme/store-web/pull/12",
        pauseReason: null,
        resumeRequested: false,
        activeMs: 0,
        pausedMs: 0,
        resumesAt: null,
        stopResume: "none",
        originRunId: null,
      },
    }),
  ],
  doneCount: 1,
  doneCountByProduct: { "p-store": 1 },
};
const LEFTOVER = { items: [leftoverIssue()] };
const FINISHED = {
  items: [
    summary({
      id: "0192ce07-0000-7000-8000-000000000002",
      number: 3,
      title: "終わった",
      status: "done",
      productId: "p-store",
      finishedAt: "2026-12-05T01:00:00.000Z",
    }),
  ],
  hasMore: true,
};

// 偽のサーバーの経路。`tamper` が、応答の値に手を加える。
function routesWith(tamper: (value: unknown) => unknown) {
  return {
    "GET /api/products": json({ items: tamper([STORE]) }),
    "GET /api/work-items": json(tamper(LIST)),
    "GET /api/work-items/done?limit=50": json(tamper(FINISHED)),
    "GET /api/work-items/leftover-issues": json(tamper(LEFTOVER)),
    "GET /api/work-items/0192ce07-0000-7000-8000-000000000001": json(
      tamper(ITEM),
    ),
    "GET /api/work-items/0192ce07-0000-7000-8000-000000000001/runs": json({
      items: tamper(RUNS),
    }),
    "DELETE /api/work-items/0192ce07-0000-7000-8000-000000000001": new Response(
      null,
      { status: 204 },
    ),
    "GET /api/factory": json(
      tamper(
        factory({
          attention: [
            {
              key: "paused:run-1",
              kind: "decision_needed",
              reason: "ci_files_changed",
              workItemId: "w1",
              workItemNumber: 1,
              title: "ログイン",
            },
          ],
        }),
      ),
    ),
  };
}

const PLAIN = routesWith((value) => value);
const HOSTILE_ROUTES = routesWith((value) => hostile(value));
const HOSTILE_ROUTES_WITH_PLAIN_IDS = routesWith((value) =>
  hostile(value, false),
);

// 敵意のある応答と、そうでない応答に、同じ出力を返す。`withIds` が false なら、識別子には手を加えない。
async function bothOutputs(argv: readonly string[], withIds = true) {
  const plain = await cli(argv, PLAIN, {});
  const attacked = await cli(
    argv,
    withIds ? HOSTILE_ROUTES : HOSTILE_ROUTES_WITH_PLAIN_IDS,
    {},
  );
  return { plain, attacked };
}

describe("the output of every command", () => {
  test.each([
    ["list", ["list"], true],
    ["list --done", ["list", "--done"], true],
    ["list --product", ["list", "--product", "ストア"], false],
    ["show", ["show", "16"], false],
    ["show by an id", ["show", "0192ce07-0000-7000-8000-000000000001"], false],
    ["products", ["products"], true],
    ["status", ["status"], true],
    ["leftover-issues", ["leftover-issues"], true],
    ["delete", ["delete", "16"], false],
  ])("is the same for a hostile answer (%s)", async (_case, argv, withIds) => {
    const { plain, attacked } = await bothOutputs(argv, withIds);

    expect([attacked.stdout, attacked.stderr]).toEqual([
      plain.stdout,
      plain.stderr,
    ]);
  });

  test.each([
    ["list", ["list"]],
    ["list --done", ["list", "--done"]],
    ["list --product", ["list", "--product", "ストア"]],
    ["show", ["show", "16"]],
    ["products", ["products"]],
    ["status", ["status"]],
    ["leftover-issues", ["leftover-issues"]],
    ["delete", ["delete", "16"]],
  ])("is not empty and succeeds (%s)", async (_case, argv) => {
    const { attacked } = await bothOutputs(argv, false);

    expect([attacked.code, attacked.stdout === ""]).toEqual([0, false]);
  });

  test.each([
    ["list", ["list", "--json"]],
    ["list --done", ["list", "--done", "--json"]],
    ["show", ["show", "16", "--json"]],
    ["products", ["products", "--json"]],
    ["status", ["status", "--json"]],
    ["leftover-issues", ["leftover-issues", "--json"]],
  ])("keeps no unsafe character with --json (%s)", async (_case, argv) => {
    const { attacked } = await bothOutputs(argv, false);

    expect(unsafeCharsIn(attacked.stdout.replaceAll("\n", ""))).toEqual([]);
  });

  test.each([
    ["list", ["list", "--json"], LIST],
    [
      "show",
      ["show", "16", "--json"],
      // 操作の録画と、画面の撮影の記録は、画面だけに出すので、`--json` にも出ない。
      {
        item: ITEM,
        runs: RUNS.map(
          ({ recording: _recording, screenshots: _screenshots, ...rest }) =>
            rest,
        ),
      },
    ],
  ])(
    "gives back the values of the answer with --json (%s)",
    async (_case, argv, value) => {
      const { attacked } = await bothOutputs(argv, false);

      expect(JSON.parse(attacked.stdout)).toEqual(hostile(value, false));
    },
  );

  test("keeps no unsafe character in the candidates of an ambiguous item", async () => {
    const result = await cli(
      ["show", "0192ce07"],
      {
        "GET /api/work-items": json(
          hostile({
            ...LIST,
            items: [
              LIST.items[0],
              summary({
                id: "0192ce07-0000-7000-8000-000000000009",
                number: 9,
                title: "別",
              }),
            ],
          }),
        ),
        "GET /api/work-items/done?limit=1000": json({
          items: [],
          hasMore: false,
        }),
      },
      {},
    );

    expect([result.code, unsafeCharsIn(result.stderr)]).toEqual([1, []]);
  });

  test("keeps no unsafe character in the candidates of an ambiguous product", async () => {
    const result = await cli(
      ["list", "--product", "aaaa"],
      {
        "GET /api/products": json({
          items: hostile([
            product({ id: "aaaa0001-0000-7000-8000-000000000001", name: "A" }),
            product({ id: "aaaa0002-0000-7000-8000-000000000002", name: "B" }),
          ]),
        }),
      },
      {},
    );

    expect([result.code, unsafeCharsIn(result.stderr)]).toEqual([1, []]);
  });

  test("keeps no unsafe character in the errors of the rules", async () => {
    const result = await cli(
      ["add", "t"],
      {
        "GET /api/products": json({ items: [] }),
        "POST /api/work-items": json(
          { errors: hostile([{ field: "title", code: "too_long", max: 200 }]) },
          400,
        ),
      },
      {},
    );

    expect([result.code, unsafeCharsIn(result.stderr)]).toEqual([1, []]);
  });
});
