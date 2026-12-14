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
      "日時            変えた者          対象                    項目              前   後",
      "12月10日 19:00  ファクトリー      acme/old（リポジトリ）  重なった行を削除  Web  —",
      "12月10日 18:30  人（画面か CLI）  Web（プロダクト）       拡張リポジトリ    —    acme/ext",
      "12月10日 7:00   人（MCP）         ファクトリー            レビューの投稿    切   入",
    ]);
  });

  test("says that nothing changed", () => {
    expect(renderSettingChanges([], PLAIN)).toEqual([NO_SETTING_CHANGES_TEXT]);
  });

  test("cuts the target to the width of the terminal", () => {
    expect(render({ ...PLAIN, width: 70 })[1]).toContain("…");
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
      "新しい 1000 件までを読みました。--since と --until で期間を絞ってください。",
    ],
    ["no more changes", false, 50, undefined],
  ])("says what to do for %s", (_case, hasMore, limit, expected) => {
    expect(settingChangesNotice(hasMore, limit, 1000)).toBe(expected);
  });
});
