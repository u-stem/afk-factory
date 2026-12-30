import { describe, expect, test } from "bun:test";

import type { RenderEnv } from "@/cli/context";
import { NOW, settingChanges, TIME_ZONE } from "@/cli/fakes.test-support";
import { toSafe } from "@/cli/lib/safe";
import { createStyle } from "@/cli/lib/style";
import {
  NO_SETTING_CHANGES_TEXT,
  renderSettingChanges,
  settingChangesNotice,
} from "@/cli/render/setting-changes";

const PLAIN: RenderEnv = {
  style: createStyle(false),
  width: undefined,
  now: NOW,
  timeZone: TIME_ZONE,
};

function render(env: RenderEnv = PLAIN): string[] {
  return renderSettingChanges(toSafe(settingChanges().items), env);
}

describe("renderSettingChanges", () => {
  test("puts a change on a row, with the one who changed and the value before and after", () => {
    expect(render()).toEqual([
      "日時            入口               対象                項目            前    後",
      "12月10日 19:00  ファクトリー       Docs（プロダクト）  完全に削除      —     —",
      "12月10日 18:30  API（画面か CLI）  Web（プロダクト）   拡張リポジトリ  —     acme/ext",
      "12月10日 7:00   MCP                ファクトリー        レビューの投稿  無効  有効",
    ]);
  });

  test("shows a row that could not be read on one line, between the others", () => {
    const [first, ...rest] = settingChanges().items;
    const lines = renderSettingChanges(
      toSafe(
        first === undefined
          ? []
          : [first, { id: 9, unreadable: "before" as const }, ...rest],
      ),
      PLAIN,
    );

    expect(lines[2]).toBe(
      "—               —                  読めない行（#9）    読めなかった列: before  —     —",
    );
  });

  test("does not cut a long value", () => {
    const [change] = settingChanges().items;
    const long = "x".repeat(80);
    const lines = renderSettingChanges(
      toSafe(change === undefined ? [] : [{ ...change, after: long }]),
      PLAIN,
    );

    expect(lines[1]).toEndWith(long);
  });

  test("puts a value of several lines on one line", () => {
    const [change] = settingChanges().items;
    const lines = renderSettingChanges(
      toSafe(change === undefined ? [] : [{ ...change, after: "a\nb" }]),
      PLAIN,
    );

    expect(lines).toHaveLength(2);
  });

  test.each([
    ["a pipe", undefined, "Made by A By: B"],
    ["a terminal", 200, "Made by A By: B → By: C"],
  ])(
    "puts a commit signature of several lines on one line, on %s",
    (_case, width, expected) => {
      const [change] = settingChanges().items;
      const lines = renderSettingChanges(
        toSafe(
          change === undefined
            ? []
            : [
                {
                  ...change,
                  scope: "factory" as const,
                  key: "commitSignature",
                  before: "Made by A\n\nBy: B",
                  after: "By: C",
                },
              ],
        ),
        { ...PLAIN, width },
      );

      const found = lines.filter((line) => line.includes("コミットの署名"));
      expect(found).toEqual([expect.stringContaining(expected)]);
    },
  );

  test("says that nothing changed", () => {
    expect(renderSettingChanges([], PLAIN)).toEqual([NO_SETTING_CHANGES_TEXT]);
  });

  test("says what changed first, with two lines for a change, on a terminal", () => {
    expect(render({ ...PLAIN, width: 80 })).toEqual([
      "12月10日 19:00  完全に削除      — → —",
      "                Docs（プロダクト） · ファクトリー",
      "12月10日 18:30  拡張リポジトリ  — → acme/ext",
      "                Web（プロダクト） · API（画面か CLI）",
      "12月10日 7:00   レビューの投稿  無効 → 有効",
      "                ファクトリー · MCP",
    ]);
  });

  test("wraps a long value under the values, and cuts nothing", () => {
    const [change] = settingChanges().items;
    const lines = renderSettingChanges(
      toSafe(
        change === undefined
          ? []
          : [
              {
                ...change,
                after: "acme/store-web acme/store-api acme/store-docs",
              },
            ],
      ),
      { ...PLAIN, width: 50 },
    );

    expect(lines).toEqual([
      "12月10日 19:00  完全に削除  — → acme/store-web",
      "                            acme/store-api",
      "                            acme/store-docs",
      "                Docs（プロダクト） · ファクトリー",
    ]);
  });

  test("aligns the item column across the rows, and shows a row that could not be read on one line", () => {
    const [first] = settingChanges().items;
    const lines = renderSettingChanges(
      toSafe(
        first === undefined
          ? []
          : [first, { id: 9, unreadable: "before" as const }],
      ),
      { ...PLAIN, width: 80 },
    );

    expect(lines).toEqual([
      "12月10日 19:00  完全に削除        — → —",
      "                Docs（プロダクト） · ファクトリー",
      "—               読めない行（#9）  読めなかった列: before",
    ]);
  });

  test("does not stretch the item column for a very long item name", () => {
    const [change] = settingChanges().items;
    const lines = renderSettingChanges(
      toSafe(
        change === undefined
          ? []
          : [{ ...change, key: "x".repeat(60), scope: "factory" as const }],
      ),
      { ...PLAIN, width: 120 },
    );

    expect(lines[0]).toContain(`${"x".repeat(60)}  `);
  });

  test("keeps the values in a room of at least 16 columns", () => {
    const [change] = settingChanges().items;
    const lines = renderSettingChanges(
      toSafe(
        change === undefined
          ? []
          : [{ ...change, after: "a b c d e f g h i j k l" }],
      ),
      { ...PLAIN, width: 20 },
    );

    expect(lines.slice(0, 2)).toEqual([
      "12月10日 19:00  完全に削除  — → a b c d e f",
      "                            g h i j k l",
    ]);
  });

  test("dims the date and the line below, and makes the item bold when colors are on", () => {
    const [change] = settingChanges().items;
    const lines = renderSettingChanges(
      toSafe(change === undefined ? [] : [change]),
      { ...PLAIN, width: 80, style: createStyle(true) },
    );

    expect(lines).toEqual([
      "\u001b[2m12月10日 19:00\u001b[22m  \u001b[1m完全に削除\u001b[22m  — → —",
      "                \u001b[2mDocs（プロダクト） · ファクトリー\u001b[22m",
    ]);
  });

  test("keeps the table for the output that is not a terminal", () => {
    expect(render()[0]).toBe(
      "日時            入口               対象                項目            前    後",
    );
  });

  test("does not put the text of the server into the lines as a control character", () => {
    const [change] = settingChanges().items;
    const lines = renderSettingChanges(
      toSafe(
        change === undefined
          ? []
          : [{ ...change, targetLabel: "acme/\u001b[31mold" }],
      ),
      PLAIN,
    );

    expect(lines.join("\n")).not.toContain("\u001b");
  });
});

describe("settingChangesNotice", () => {
  test.each([
    [
      "more changes under the ceiling",
      true,
      50,
      "さらに古い変更があります。--limit で件数を増やせます。",
    ],
    [
      "more changes at the ceiling",
      true,
      1000,
      "新しい1000件までを読みました。--since と --until で期間を絞ってください。",
    ],
    ["no more changes", false, 50, undefined],
  ])("says what to do for %s", (_case, hasMore, limit, expected) => {
    expect(settingChangesNotice(hasMore, limit, 1000)).toBe(expected);
  });
});
