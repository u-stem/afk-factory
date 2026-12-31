import { describe, expect, test } from "bun:test";

import {
  cli,
  detail,
  json,
  jsonWithoutStartAfter,
  run,
  summary,
} from "@/cli/fakes.test-support";
import type { Run } from "@/shared/api-types";

const ITEM = summary({
  id: "0192ce07-0000-7000-8000-000000000016",
  number: 16,
  title: "ログインを直す",
  status: "failed",
});
const DETAIL = detail({
  id: ITEM.id,
  number: 16,
  title: "ログインを直す",
  status: "failed",
});
const RUNS = [run({ result: "failed", failureKind: "checks_failed" })];

const ROUTES = {
  "GET /api/work-items": json({
    items: [ITEM],
    doneCount: 0,
    doneCountByProduct: {},
  }),
  [`GET /api/work-items/${ITEM.id}`]: json(DETAIL),
  [`GET /api/work-items/${ITEM.id}/runs`]: json({ items: RUNS }),
  "GET /api/products": json({ items: [] }),
  "GET /api/work-items/done?limit=1000": json({ items: [], hasMore: false }),
};

describe("afktory show", () => {
  test("shows the item found by its number", async () => {
    const result = await cli(["show", "16"], ROUTES);

    expect(result.stdout.split("\n")[0]).toBe("AFK-16  ログインを直す");
  });

  test("shows the item found by the start of its id", async () => {
    const result = await cli(["show", "0192ce07-0000"], ROUTES);

    expect(result.stdout.split("\n")[0]).toBe("AFK-16  ログインを直す");
  });

  test("tells the URL of the screen of the item", async () => {
    const result = await cli(["show", "16"], ROUTES);

    expect(result.stdout).toMatch(
      new RegExp(`\\n  画面 +http://127.0.0.1:23500/items/${ITEM.id}\\n`),
    );
  });

  test("shows the start time under the status", async () => {
    const result = await cli(["show", "16"], {
      ...ROUTES,
      [`GET /api/work-items/${ITEM.id}`]: json(
        detail({
          id: ITEM.id,
          number: 16,
          startBlocker: "scheduled",
          startAfter: "2026-12-24T08:00:00.000Z",
        }),
      ),
      [`GET /api/work-items/${ITEM.id}/runs`]: json({ items: [] }),
    });

    expect(result.stdout).toMatch(
      /\n {2}状態 +[^\n]*着手待ち\n +12月24日 17:00 から\n/,
    );
  });

  test.each([
    ["on", true, "  録画を残す  有効"],
    ["off", false, undefined],
  ])(
    "shows the choice to keep a recording when it is %s",
    async (_case, recording, line) => {
      const result = await cli(["show", "16"], {
        ...ROUTES,
        [`GET /api/work-items/${ITEM.id}`]: json(
          detail({ id: ITEM.id, number: 16, recording }),
        ),
      });

      expect(
        result.stdout.split("\n").find((text) => text.includes("録画を残す")),
      ).toBe(line);
    },
  );

  test.each([
    ["chose Docker", true, "  Docker  使う"],
    ["did not", false, undefined],
  ])("shows whether a setup %s", async (_case, docker, line) => {
    const result = await cli(["show", "16"], {
      ...ROUTES,
      [`GET /api/work-items/${ITEM.id}`]: json(
        detail({ id: ITEM.id, number: 16, kind: "setup", docker }),
      ),
    });

    expect(
      result.stdout
        .split("\n")
        .find((text) => text.includes("Docker"))
        ?.replaceAll(/ {2,}/g, "  "),
    ).toBe(line);
  });

  test("shows a queued item of an old server that does not know the start time", async () => {
    const result = await cli(["show", "16"], {
      ...ROUTES,
      [`GET /api/work-items/${ITEM.id}`]: jsonWithoutStartAfter(
        detail({ id: ITEM.id, number: 16, title: "ログインを直す" }),
      ),
      [`GET /api/work-items/${ITEM.id}/runs`]: json({ items: [] }),
    });

    expect([result.code, result.stdout.split("\n")[0]]).toEqual([
      0,
      "AFK-16  ログインを直す",
    ]);
  });

  describe("the sandbox of the run", () => {
    const SANDBOX = `GET /api/work-items/${ITEM.id}/sandbox`;
    const RUNNING = {
      ...ROUTES,
      [`GET /api/work-items/${ITEM.id}`]: json(
        detail({ id: ITEM.id, number: 16, status: "running" }),
      ),
    };

    test("comes last, with its containers", async () => {
      const result = await cli(["show", "16"], {
        ...RUNNING,
        [SANDBOX]: json({
          sandbox: {
            state: "running",
            usage: {
              memory: { used: 1_200_000_000, total: 8_600_000_000 },
              containers: [
                { name: "db", state: "running", memoryBytes: 410_000_000 },
                { name: "migrate", state: "finished", memoryBytes: null },
              ],
              omittedContainers: 2,
            },
          },
        }),
      });

      expect(result.stdout.split("\n\n").at(-1)?.split("\n")).toEqual([
        "VM 動作中 · メモリ 1.2 GB / 8.6 GB",
        "  db       動作中  410 MB",
        "  migrate  終了",
        "  ほか2件",
        "",
      ]);
    });

    test.each([
      [{ state: "making" }, "VM 用意しています"],
      [{ state: "stopped" }, "VM 停止中"],
      [
        { state: "running", usage: null },
        "VM 動作中\n  Docker の様子を読めません",
      ],
      [
        {
          state: "running",
          usage: { memory: null, containers: null, omittedContainers: 0 },
        },
        "VM 動作中\n  Docker の様子を読めません",
      ],
      [
        {
          state: "running",
          usage: {
            memory: null,
            containers: [{ name: "db", state: "starting", memoryBytes: null }],
            omittedContainers: 0,
          },
        },
        "VM 動作中\n  db  起動中",
      ],
    ])("is told in short: %j", async (sandbox, text) => {
      const result = await cli(["show", "16"], {
        ...RUNNING,
        [SANDBOX]: json({ sandbox }),
      });

      expect(result.stdout.split("\n\n").at(-1)?.trimEnd()).toBe(text);
    });

    test.each([
      ["there is none", json({ sandbox: null })],
      ["the server is old", json({ error: "Not Found" }, 404)],
      ["the VMs cannot be listed", json({ error: "x" }, 503)],
      ["it cannot be read", json({ error: "Internal Server Error" }, 500)],
    ])("is left out when %s", async (_case, answer) => {
      const result = await cli(["show", "16"], {
        ...RUNNING,
        [SANDBOX]: answer,
      });

      expect([result.code, result.stdout.includes("VM")]).toEqual([0, false]);
    });

    // VM の様子は、読むのに十数秒かかることがある。
    test("is read after the rest was printed", async () => {
      let printed = "";
      let printedBefore = "";
      await cli(
        ["show", "16"],
        {
          ...RUNNING,
          [SANDBOX]: () => {
            printedBefore = printed;
            return Response.json({ sandbox: { state: "stopped" } });
          },
        },
        {
          out: (text) => {
            printed += text;
          },
        },
      );

      expect(printed.slice(printedBefore.length)).toBe("\nVM 停止中\n");
    });
  });

  test("lists the runs", async () => {
    const result = await cli(["show", "16"], ROUTES);

    expect(result.stdout).toContain("実行 1");
  });

  test.each([
    ["at a terminal", true],
    ["outside a terminal", false],
  ])(
    "prints the item and its runs with --json, without the records of the recording and the screenshots, %s",
    async (_case, outIsTty) => {
      const headSha = "a".repeat(40);
      const recorded = run({
        recording: { headSha, outcome: "recorded", reason: null },
        screenshots: {
          headSha,
          mockupApproved: true,
          mockupOfParent: false,
          outcome: "captured",
          reason: null,
          screens: [{ name: "設定", wide: true, narrow: true }],
        },
      });
      const {
        recording: _recording,
        screenshots: _screenshots,
        ...rest
      } = recorded;

      const result = await cli(
        ["show", "16", "--json"],
        {
          ...ROUTES,
          [`GET /api/work-items/${ITEM.id}/runs`]: json({ items: [recorded] }),
        },
        { outIsTty },
      );

      expect(JSON.parse(result.stdout)).toEqual({ item: DETAIL, runs: [rest] });
    },
  );

  test("exits with 1 when the item is gone before it is read", async () => {
    const result = await cli(["show", "16"], {
      ...ROUTES,
      [`GET /api/work-items/${ITEM.id}`]: json({ error: "Not Found" }, 404),
    });

    expect(result.code).toBe(1);
  });

  test("exits with 1 for a number that does not exist", async () => {
    const result = await cli(["show", "99"], {
      ...ROUTES,
      "GET /api/work-items/done?limit=1000": json({
        items: [],
        hasMore: false,
      }),
    });

    expect([result.code, result.stderr]).toEqual([
      1,
      [
        "afktory: AFK-99 のタスクは見つかりません。",
        "  一覧は afktory list（終わったタスクは afktory list --done）で見られます。",
        "",
      ].join("\n"),
    ]);
  });

  test("exits with 2 when no item is given", async () => {
    const result = await cli(["show"], ROUTES);

    expect([result.code, result.stderr]).toEqual([
      2,
      [
        "afktory: <タスク> を指定してください。",
        "  使い方: afktory show --help",
        "",
      ].join("\n"),
    ]);
  });
});

describe("afktory show of an investigation", () => {
  const INVESTIGATION = summary({
    id: ITEM.id,
    number: 16,
    title: "ビルドが遅い理由",
    kind: "investigation",
    status: "reported",
  });
  const REPORT: NonNullable<Run["report"]> = {
    overview: "CI のキャッシュが効かない理由を、ワークフローを読んで調べた。",
    conclusion: "キャッシュが毎回空になっています。",
    confidence: "medium",
    confidenceReason: "ワークフローを読んだが、動かしていない。",
    findings: [
      {
        title: "キャッシュの鍵がない",
        body: "鍵を設定していません。\n\n直せば速くなります。",
        references: [".github/workflows/ci.yml:12", "docs/ci.md"],
      },
      { title: "並列度", body: "", references: [] },
    ],
    scope: ["`.github/workflows/` を読んだ"],
    unverified: ["ランナーが共有か"],
    nextSteps: ["鍵を設定する"],
    unstructured: false,
    truncated: false,
  };

  const SECTION_LABELS = [
    "調査結果",
    "  概要",
    "  調べた範囲",
    "  結論",
    "  確認していないこと",
    "  次の一手",
    "  調査内容",
  ];

  function routesOf(
    detailOverrides: Parameters<typeof detail>[0],
    runOverrides: Parameters<typeof run>[0],
  ) {
    return {
      ...ROUTES,
      "GET /api/work-items": json({
        items: [INVESTIGATION],
        doneCount: 0,
        doneCountByProduct: {},
      }),
      [`GET /api/work-items/${ITEM.id}`]: json(
        detail({
          id: ITEM.id,
          number: 16,
          title: "ビルドが遅い理由",
          kind: "investigation",
          status: "reported",
          ...detailOverrides,
        }),
      ),
      [`GET /api/work-items/${ITEM.id}/runs`]: json({
        items: [run({ phase: "reporting", ...runOverrides })],
      }),
    };
  }

  test("prints the sections of the report in order, each with its label", async () => {
    const result = await cli(["show", "16"], routesOf({}, { report: REPORT }));

    expect(
      result.stdout.split("\n").filter((line) => SECTION_LABELS.includes(line)),
    ).toEqual(SECTION_LABELS);
  });

  test("prints the overview first, with the scope under it", async () => {
    const result = await cli(["show", "16"], routesOf({}, { report: REPORT }));

    expect(result.stdout).toContain(
      "  概要\n  │ CI のキャッシュが効かない理由を、ワークフローを読んで調べた。\n\n  調べた範囲\n    - `.github/workflows/` を読んだ\n\n  結論\n",
    );
  });

  test("prints only the scope under the overview label when there is no overview text", async () => {
    const result = await cli(
      ["show", "16"],
      routesOf({}, { report: { ...REPORT, overview: null } }),
    );

    expect(result.stdout).toContain(
      "  概要\n\n  調べた範囲\n    - `.github/workflows/` を読んだ\n\n  結論\n",
    );
  });

  test("leaves out the overview when there is neither an overview text nor a scope", async () => {
    const result = await cli(
      ["show", "16"],
      routesOf({}, { report: { ...REPORT, overview: " ", scope: [] } }),
    );

    expect(result.stdout).not.toContain("概要");
  });

  test("puts no blank line before the conclusion when the overview is left out", async () => {
    const result = await cli(
      ["show", "16"],
      routesOf({}, { report: { ...REPORT, overview: null, scope: [] } }),
    );

    expect(result.stdout).not.toContain("\n\n  結論");
  });

  test("never says that there is no overview", async () => {
    const result = await cli(
      ["show", "16"],
      routesOf({}, { report: { ...REPORT, overview: null, scope: [] } }),
    );

    expect(result.stdout).not.toContain("概要はありません");
  });

  test("prints the confidence alone when there is no reason", async () => {
    const result = await cli(
      ["show", "16"],
      routesOf({}, { report: { ...REPORT, confidenceReason: null } }),
    );

    expect(result.stdout).toContain(
      "  │ キャッシュが毎回空になっています。\n    確信度: 中\n",
    );
  });

  test("prints the confidence and its reason on one line under the conclusion", async () => {
    const result = await cli(["show", "16"], routesOf({}, { report: REPORT }));

    expect(result.stdout).toContain(
      "  │ キャッシュが毎回空になっています。\n    確信度: 中 · ワークフローを読んだが、動かしていない。\n",
    );
  });

  test("prints the confidence on one line even when the reason has a line break", async () => {
    const result = await cli(
      ["show", "16"],
      routesOf(
        {},
        { report: { ...REPORT, confidenceReason: "読んだ\n動かした" } },
      ),
    );

    expect(result.stdout).toContain("    確信度: 中 · 読んだ 動かした\n");
  });

  test("prints no confidence line for a report without one", async () => {
    const result = await cli(
      ["show", "16"],
      routesOf(
        {},
        {
          report: { ...REPORT, confidence: null, confidenceReason: null },
        },
      ),
    );

    expect(result.stdout).not.toContain("確信度");
  });

  test("prints the conclusion and the body of a finding with a border on each line", async () => {
    const result = await cli(["show", "16"], routesOf({}, { report: REPORT }));

    expect(result.stdout).toContain(
      "  │ キャッシュが毎回空になっています。\n    確信度: 中 · ワークフローを読んだが、動かしていない。\n",
    );
  });

  test("prints the body of a finding with a border on each line, under the findings label", async () => {
    const result = await cli(["show", "16"], routesOf({}, { report: REPORT }));

    expect(result.stdout).toContain(
      "  調査内容\n  1. キャッシュの鍵がない\n  │ 鍵を設定していません。\n  │\n  │ 直せば速くなります。\n",
    );
  });

  test("prints the references of a finding, one per line", async () => {
    const result = await cli(["show", "16"], routesOf({}, { report: REPORT }));

    expect(result.stdout).toContain(
      "    参照:\n      .github/workflows/ci.yml:12\n      docs/ci.md\n",
    );
  });

  test("prints a finding without a body or references as its title only", async () => {
    const result = await cli(["show", "16"], routesOf({}, { report: REPORT }));

    expect(result.stdout).toContain("  2. 並列度\n\n");
  });

  test("prints what is not verified and the next steps as bullets under the confidence", async () => {
    const result = await cli(["show", "16"], routesOf({}, { report: REPORT }));

    expect(result.stdout).toContain(
      "ワークフローを読んだが、動かしていない。\n\n  確認していないこと\n    - ランナーが共有か\n\n  次の一手\n    - 鍵を設定する\n\n  調査内容\n",
    );
  });

  test("leaves out the sections that are empty", async () => {
    const result = await cli(
      ["show", "16"],
      routesOf(
        {},
        {
          report: {
            ...REPORT,
            findings: [],
            scope: [],
            unverified: [],
            nextSteps: [],
          },
        },
      ),
    );

    expect(result.stdout).not.toContain("  調査内容");
  });

  test("prints the plain text of an unstructured report without the label of a conclusion", async () => {
    const result = await cli(
      ["show", "16"],
      routesOf(
        {},
        {
          report: {
            overview: null,
            conclusion: "平文の答え",
            confidence: null,
            confidenceReason: null,
            findings: [],
            scope: [],
            unverified: [],
            nextSteps: [],
            unstructured: true,
            truncated: false,
          },
        },
      ),
    );

    expect(result.stdout).toContain("  │ 平文の答え\n");
  });

  test("tells at the end that a part of the report was left out", async () => {
    const result = await cli(
      ["show", "16"],
      routesOf({}, { report: { ...REPORT, truncated: true } }),
    );

    expect(result.stdout).toContain(
      "  2. 並列度\n\n  長いため一部を省いています。\n",
    );
  });

  test("tells that a part of an unstructured report was left out", async () => {
    const result = await cli(
      ["show", "16"],
      routesOf(
        {},
        {
          report: {
            overview: null,
            conclusion: "平文の答え",
            confidence: null,
            confidenceReason: null,
            findings: [],
            scope: [],
            unverified: [],
            nextSteps: [],
            unstructured: true,
            truncated: true,
          },
        },
      ),
    );

    expect(result.stdout).toContain(
      "  │ 平文の答え\n\n  長いため一部を省いています。\n",
    );
  });

  test("tells that the report could not be read, not that there is none", async () => {
    const result = await cli(
      ["show", "16"],
      routesOf({}, { report: null, reportUnreadable: true }),
    );

    expect(result.stdout).toContain("  調査結果を読み込めませんでした。\n");
  });

  test("prints no result section for a run that has no report and none that cannot be read", async () => {
    const result = await cli(
      ["show", "16"],
      routesOf({}, { report: null, reportUnreadable: false }),
    );

    expect(result.stdout).not.toContain("調査結果");
  });

  test("does not tell that a part was left out when nothing was", async () => {
    const result = await cli(["show", "16"], routesOf({}, { report: REPORT }));

    expect(result.stdout).not.toContain("長いため");
  });

  test("tells how to finish the item when the result can be confirmed", async () => {
    const result = await cli(
      ["show", "16"],
      routesOf({ confirmRunId: "run-1" }, { report: REPORT }),
    );

    expect(result.stdout).toContain("読んだら: afktory confirm 16 --run 1");
  });

  test("does not tell how to finish the item when it cannot be confirmed", async () => {
    const result = await cli(
      ["show", "16"],
      routesOf({ status: "done" }, { report: REPORT }),
    );

    expect(result.stdout).not.toContain("afktory confirm");
  });

  test("strips the control characters that the agent wrote", async () => {
    const result = await cli(
      ["show", "16"],
      routesOf(
        {},
        { report: { ...REPORT, conclusion: "ok\u001b[31mred\u001b[0m" } },
      ),
    );

    expect(result.stdout).not.toContain("\u001b");
  });

  test("prints nothing of a report when the item waits again", async () => {
    const result = await cli(
      ["show", "16"],
      routesOf({ status: "todo" }, { report: REPORT }),
    );

    expect(result.stdout).not.toContain("調査結果");
  });

  test("names the phases of the run in the words of an investigation", async () => {
    const result = await cli(
      ["show", "16"],
      routesOf({}, { report: REPORT, phase: "implementing" }),
    );

    expect(result.stdout).toContain("調査 ·");
  });
});
