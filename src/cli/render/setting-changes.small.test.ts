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
      "日時            入口               対象                項目            前  後",
      "12月10日 19:00  ファクトリー       Docs（プロダクト）  完全に削除      —   —",
      "12月10日 18:30  API（画面か CLI）  Web（プロダクト）   拡張リポジトリ  —   acme/ext",
      "12月10日 7:00   MCP                ファクトリー        レビューの投稿  切  入",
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
      "—               —                  読めない行（#9）    読めなかった列: before  —   —",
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

  test("says that nothing changed", () => {
    expect(renderSettingChanges([], PLAIN)).toEqual([NO_SETTING_CHANGES_TEXT]);
  });

  test("moves the item and the values to a line below when the width is short", () => {
    expect(render({ ...PLAIN, width: 50 }).slice(0, 4)).toEqual([
      "日時            入口               対象",
      "                項目            前  後",
      "12月10日 19:00  ファクトリー       Docs（プロダクト）",
      "                完全に削除      —   —",
    ]);
  });

  test("does not move anything when the row fits", () => {
    expect(render({ ...PLAIN, width: 200 })).toEqual(render());
  });

  test("wraps a long value of the after column under itself", () => {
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
      { ...PLAIN, width: 60 },
    );

    expect(lines.slice(3, 6)).toEqual([
      "                完全に削除  —   acme/store-web",
      "                                acme/store-api",
      "                                acme/store-docs",
    ]);
  });

  test("dims the date, the entry and the value before, and makes the target bold", () => {
    const [change] = settingChanges().items;
    const lines = renderSettingChanges(
      toSafe(change === undefined ? [] : [change]),
      { ...PLAIN, style: createStyle(true) },
    );

    expect(lines[1]).toBe(
      "\u001b[2m12月10日 19:00\u001b[22m  \u001b[2mファクトリー\u001b[22m  \u001b[1mDocs（プロダクト）\u001b[22m  完全に削除  \u001b[2m—\u001b[22m   —",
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
