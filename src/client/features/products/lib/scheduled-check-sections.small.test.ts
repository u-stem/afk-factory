import { describe, expect, test } from "bun:test";

import type { ProductScheduledCheckRow } from "@/client/features/products/api/products-api";
import {
  checkSectionOf,
  scheduledCheckListModel,
} from "@/client/features/products/lib/scheduled-check-sections";
import { scheduledCheckPath } from "@/shared/scheduled-check-path";

const NOW = new Date(2026, 11, 29, 10, 0);
const SETTING = {
  id: "c1",
  enabled: true,
  approvedCommand: "bun audit",
  schedule: { cadence: "daily", minuteOfDay: 540 },
  passGhLogin: false,
} as const;
const PROGRESS: NonNullable<ProductScheduledCheckRow["progress"]> = {
  activity: null,
  nextDueAt: new Date(2026, 11, 30, 9, 0).toISOString(),
  block: null,
  last: null,
};

function row(
  over: Partial<ProductScheduledCheckRow> = {},
): ProductScheduledCheckRow {
  return {
    product: { id: "p1", name: "会計" },
    repository: { id: "r1", fullName: "acme/web" },
    name: "依存の脆弱性",
    state: "ready",
    registration: { run: "bun audit", prompt: "Look into it." },
    setting: SETTING,
    progress: PROGRESS,
    results: [],
    ...over,
  };
}

function rowsOf(rows: readonly ProductScheduledCheckRow[], onPhone = false) {
  return scheduledCheckListModel({ rows, now: NOW, onPhone, failed: false })
    .sections;
}

describe("checkSectionOf", () => {
  test.each([
    ["runs at its times", {}, "planned"],
    ["was not read yet but is on", { state: "config_unread" }, "planned"],
    ["waits for an approval", { state: "command_changed" }, "attention"],
    [
      "could not run",
      {
        progress: { ...PROGRESS, block: "cannot_run" },
      },
      "attention",
    ],
    ["has no setting", { state: "unset", setting: null }, "unset"],
    ["is disabled", { setting: { ...SETTING, enabled: false } }, "disabled"],
    [
      "was disabled before its command changed",
      { state: "command_changed", setting: { ...SETTING, enabled: false } },
      "disabled",
    ],
    ["left the file", { state: "not_in_config" }, "disabled"],
  ] as const)("puts a check that %s in its place", (_case, over, section) => {
    expect(checkSectionOf(row(over))).toBe(section);
  });
});

describe("scheduledCheckListModel", () => {
  test("lists the sections in the order to act on, and leaves out the empty ones", () => {
    const sections = rowsOf([
      row({ setting: { ...SETTING, enabled: false } }),
      row({ state: "unset", setting: null, progress: null }),
      row(),
    ]);

    expect(sections.map(({ id, folds }) => [id, folds])).toEqual([
      ["planned", false],
      ["unset", false],
      ["disabled", true],
    ]);
  });

  test("sorts the plan by what comes next, with a running check first", () => {
    const at = (day: number) => new Date(2026, 11, day, 9, 0).toISOString();
    const named = (name: string, progress: Partial<typeof PROGRESS>) =>
      row({ name, progress: { ...PROGRESS, ...progress } });
    const [planned] = rowsOf([
      named("later", { nextDueAt: at(31) }),
      row({ name: "no time", progress: null }),
      named("no time either", { nextDueAt: null }),
      named("next", { nextDueAt: at(30) }),
      row({ name: "running", progress: { ...PROGRESS, activity: "running" } }),
    ]);

    expect(planned?.rows.map(({ name }) => name)).toEqual([
      "running",
      "next",
      "later",
      "no time",
      "no time either",
    ]);
  });

  test("shows the last result and the next time of a planned check", () => {
    const last = {
      outcome: "passed",
      reason: null,
      finishedAt: new Date(2026, 11, 29, 9, 0).toISOString(),
    } as const;
    const check = {
      productId: "p1",
      repository: "acme/web",
      name: "依存の脆弱性",
    };
    const [planned] = rowsOf([row({ progress: { ...PROGRESS, last } })]);

    expect(planned?.rows).toEqual([
      {
        key: scheduledCheckPath(check),
        target: {
          kind: "check",
          check,
        },
        name: "依存の脆弱性",
        product: "会計",
        reason: undefined,
        last: "問題なし",
        next: { kind: "time", text: "12月30日 9:00" },
        action: undefined,
      },
    ]);
  });

  test("names the work item that the last round added", () => {
    const last = {
      outcome: "item_added",
      reason: null,
      finishedAt: NOW.toISOString(),
    } as const;
    const result = { ...last, id: 1, workItem: { id: "w1", number: 52 } };
    const lastOf = (results: ProductScheduledCheckRow["results"]) =>
      rowsOf([row({ progress: { ...PROGRESS, last }, results })])[0]?.rows[0]
        ?.last;

    expect([lastOf([result]), lastOf([{ ...result, workItem: null }])]).toEqual(
      ["AFK-52 を追加した", "タスクを追加した"],
    );
  });

  test("tells why a check stopped and what to do about it", () => {
    const [attention] = rowsOf([
      row({ state: "command_changed" }),
      row({ progress: { ...PROGRESS, block: "unverified" } }),
    ]);

    expect(
      attention?.rows.map(({ reason, action, last, next }) => [
        reason,
        action,
        last,
        next,
      ]),
    ).toEqual([
      [
        "コマンドが変わったので、承認するまで実行されません",
        "承認する",
        undefined,
        undefined,
      ],
      [
        "通信エラーなどで結果を確認できていません",
        "確認する",
        undefined,
        undefined,
      ],
    ]);
  });

  test("offers to set up a check, except on a phone", () => {
    const unset = row({ state: "unset", setting: null, progress: null });
    const changed = row({ state: "command_changed" });
    const actions = (onPhone: boolean) =>
      rowsOf([unset, changed], onPhone).flatMap(({ rows }) =>
        rows.map(({ action }) => action),
      );

    expect([actions(false), actions(true)]).toEqual([
      ["承認する", "設定する"],
      ["確認する", undefined],
    ]);
  });

  test("tells about a check that left the file", () => {
    const [stopped] = rowsOf([row({ state: "not_in_config" })]);

    expect(stopped?.rows[0]?.reason).toBe("設定ファイルにありません");
  });

  test("lists a repository that could not be read as something to fix, and nothing while it is being read", () => {
    const unread = (state: ProductScheduledCheckRow["state"], id: string) =>
      row({
        state,
        name: null,
        registration: null,
        setting: null,
        progress: null,
        repository: { id, fullName: `acme/${id}` },
      });
    const attentionOf = (onPhone: boolean) =>
      rowsOf(
        [
          unread("config_unread", "a"),
          unread("config_invalid", "b"),
          unread("config_unreadable", "c"),
          row({ state: "command_changed" }),
        ],
        onPhone,
      ).map(({ id, rows }) => [
        id,
        rows.map(({ target, name, reason, action }) => [
          target.kind,
          name,
          reason,
          action,
        ]),
      ]);
    const changed = [
      "check",
      "依存の脆弱性",
      "コマンドが変わったので、承認するまで実行されません",
    ];
    const invalid = [
      "settings",
      "acme/b",
      "設定ファイルの形式が正しくないので、点検を読み取れません",
    ];
    const unreadable = [
      "settings",
      "acme/c",
      "設定ファイルを読み取れないので、点検を確認できません",
    ];

    expect([attentionOf(false), attentionOf(true)]).toEqual([
      [
        [
          "attention",
          [
            [...changed, "承認する"],
            [...invalid, "設定を直す"],
            [...unreadable, "設定を直す"],
          ],
        ],
      ],
      [
        [
          "attention",
          [
            [...changed, "確認する"],
            [...invalid, "Mac で直す"],
            [...unreadable, "Mac で直す"],
          ],
        ],
      ],
    ]);
  });

  test("explains how to register only without a check, and calls it none only when all was read", () => {
    const guide = (rows: readonly ProductScheduledCheckRow[], failed = false) =>
      scheduledCheckListModel({ rows, now: NOW, onPhone: false, failed }).guide;
    const unread = row({ name: null, state: "config_unread", setting: null });

    expect([
      guide([row()]),
      guide([]),
      guide([], true),
      guide([unread]),
    ]).toEqual([undefined, "none", "unknown", "unknown"]);
  });
});
