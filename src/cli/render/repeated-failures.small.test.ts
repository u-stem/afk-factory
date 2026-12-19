import { describe, expect, test } from "bun:test";

import type { RenderEnv } from "@/cli/context";
import { NOW, repeatedFailures, TIME_ZONE } from "@/cli/fakes.test-support";
import { toSafe } from "@/cli/lib/safe";
import { createStyle } from "@/cli/lib/style";
import {
  noRepeatedFailuresText,
  renderRepeatedFailures,
} from "@/cli/render/repeated-failures";

const PLAIN: RenderEnv = {
  style: createStyle(false),
  width: undefined,
  now: NOW,
  timeZone: TIME_ZONE,
};

function render(env: RenderEnv = PLAIN): string[] {
  return renderRepeatedFailures(toSafe(repeatedFailures()), env, undefined);
}

describe("renderRepeatedFailures", () => {
  test("lists a failure on a row of the table with its counts and its last time", () => {
    expect(render().slice(0, 3)).toEqual([
      "リポジトリ  失敗の種類                        失敗した検証  回数  作業項目  最後の失敗",
      "acme/web    検証が通りませんでした            lint             4         2  12月3日 10:00",
      "acme/api    準備のコマンドが通りませんでした  —                3         3  12月2日 19:00",
    ]);
  });

  test("names the failure above the runs that failed", () => {
    expect(render().slice(4, 5)).toEqual([
      "acme/web  検証が通りませんでした（lint）",
    ]);
  });

  test("lists the Claude Code versions of the failed runs under the failure", () => {
    expect(render().slice(5, 6)).toEqual(["  Claude Code 2.1.348、2.1.349"]);
  });

  test("lists the id and the attempt of each run that failed", () => {
    expect(render().slice(6, 8)).toEqual([
      "  0192ce07-8c4f-7d66-afec-2482b5c9b03c  2回目  12月3日 9:00",
      "  0192ce07-8c4f-7d66-afec-2482b5c9b03e  1回目  12月2日 9:00",
    ]);
  });

  test("names a failure without a check by the kind alone", () => {
    expect(render()[9]).toBe("acme/api  準備のコマンドが通りませんでした");
  });

  test("leaves out the versions line of a failure without a known version", () => {
    expect(render()[10]).toContain("0192ce07-8c4f-7d66-afec-2482b5c9b040");
  });

  test("folds the counts under the kind of the failure when the width is short", () => {
    expect(render({ ...PLAIN, width: 60 }).slice(0, 5)).toEqual([
      "リポジトリ  失敗の種類                        失敗した検証",
      "            回数  作業項目  最後の失敗",
      "acme/web    検証が通りませんでした            lint",
      "               4         2  12月3日 10:00",
      "acme/api    準備のコマンドが通りませんでした  —",
    ]);
  });

  test("wraps the kind of the failure under itself when the width is shorter", () => {
    expect(render({ ...PLAIN, width: 30 }).slice(2, 5)).toEqual([
      "acme/web    検証が通りま  lint",
      "            せんでした",
      "               4         2  12月3日 10:00",
    ]);
  });

  test("never cuts what the kind of the failure says", () => {
    const text = render({ ...PLAIN, width: 40 }).join("");

    expect(text).not.toContain("…");
  });

  test("puts a mark before the kind of the failure on a terminal", () => {
    const lines = render({ ...PLAIN, style: createStyle(false, true) });

    expect(lines[1]).toContain("✗ 検証が通りませんでした");
  });

  test("makes the repository bold and dims the counts of the items and the time when colors are on", () => {
    const lines = render({ ...PLAIN, style: createStyle(true) });

    expect(lines[1]).toBe(
      "\u001b[1macme/web\u001b[22m    \u001b[31m✗\u001b[39m 検証が通りませんでした            lint             4         \u001b[2m2\u001b[22m  \u001b[2m12月3日 10:00\u001b[22m",
    );
  });

  test("wraps the name of the failure above the runs when the width is short", () => {
    expect(render({ ...PLAIN, width: 30 }).slice(10, 12)).toEqual([
      "acme/web  検証が通りませんでし",
      "  た（lint）",
    ]);
  });

  test("does not put the text of the server into the lines as a control character", () => {
    const report = repeatedFailures();
    const lines = renderRepeatedFailures(
      toSafe({
        ...report,
        groups: report.groups.map((group) => ({
          ...group,
          failedCheck: "li\u001b[31mnt",
        })),
      }),
      PLAIN,
      undefined,
    );

    expect(lines.join("\n")).not.toContain("\u001b");
  });

  test("keeps the name of a check with a line break on one line", () => {
    const report = repeatedFailures();
    const lines = renderRepeatedFailures(
      toSafe({
        ...report,
        groups: report.groups.map((group) => ({
          ...group,
          failedCheck: "li\nnt\tfast",
        })),
      }),
      PLAIN,
      undefined,
    );

    expect(lines[4]).toBe("acme/web  検証が通りませんでした（li nt fast）");
  });

  test("says that no failure repeated", () => {
    expect(
      renderRepeatedFailures(
        toSafe(repeatedFailures({ groups: [] })),
        PLAIN,
        undefined,
      ),
    ).toEqual([noRepeatedFailuresText(3, undefined)]);
  });

  test("names the threshold in the line that says nothing repeated", () => {
    expect(noRepeatedFailuresText(3, undefined)).toBe(
      "この期間に同じ失敗が3回以上あったものはありません。",
    );
  });

  test("names the version in the line that says nothing repeated", () => {
    expect(noRepeatedFailuresText(3, "2.1.348")).toBe(
      "この期間に Claude Code 2.1.348 で同じ失敗が3回以上あったものはありません。",
    );
  });
});
