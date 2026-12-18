import { describe, expect, test } from "bun:test";

import type { RenderEnv } from "@/cli/context";
import { factory, NOW, TIME_ZONE } from "@/cli/fakes.test-support";
import { toSafe } from "@/cli/lib/safe";
import { createStyle } from "@/cli/lib/style";
import { renderStatus } from "@/cli/render/factory";
import type { Factory } from "@/shared/api-types";

const PLAIN: RenderEnv = {
  style: createStyle(false),
  width: undefined,
  now: NOW,
  timeZone: TIME_ZONE,
};

function withAutoRun(overrides: Partial<Factory>): Factory {
  const base = factory(overrides);
  return { ...base, settings: { ...base.settings, autoRun: true } };
}

describe("renderStatus", () => {
  test("lists the state of the factory", () => {
    const state = withAutoRun({
      running: true,
      inReviewCount: 2,
      pausedCount: 1,
      awaitingInputCount: 3,
    });

    expect(renderStatus(toSafe(state), PLAIN)).toEqual([
      "自動進行       入",
      "ログイン       ログインしています（期限: 12月27日）",
      "ファクトリー   動いています",
      "PR の確認待ち  2件",
      "入力待ち       3件",
      "一時停止       1件",
    ]);
  });

  test("lists the designs that wait for a check after the stops that wait for input", () => {
    const state = withAutoRun({ gateReviewCount: 2 });

    expect(renderStatus(toSafe(state), PLAIN)).toContain(
      "要件と設計の確認待ち  2件",
    );
  });

  test("leaves the designs that wait for a check out when there are none", () => {
    const lines = renderStatus(toSafe(withAutoRun({})), PLAIN);

    expect(lines.some((line) => line.includes("要件と設計の確認待ち"))).toBe(
      false,
    );
  });

  test("says why the factory does not start while it waits", () => {
    const state = withAutoRun({
      idleReason: "usage_limited",
      usageLimitEndsAt: "2026-12-07T06:00:00.000Z",
    });

    expect(renderStatus(toSafe(state), PLAIN).at(-1)).toBe(
      "着手しない理由  利用の上限に達しました。15:00 に再開します。",
    );
  });

  test("says that new work is held for an update", () => {
    const state = withAutoRun({
      idleReason: "held",
      hold: { until: "2026-12-07T06:00:00.000Z" },
    });

    expect(renderStatus(toSafe(state), PLAIN).at(-1)).toBe(
      "着手しない理由  更新の準備のため、新しい作業の開始を止めています",
    );
  });

  test("says the hold even when auto run is off", () => {
    const base = factory({ hold: { until: "2026-12-07T06:00:00.000Z" } });
    const state = { ...base, settings: { ...base.settings, autoRun: false } };

    expect(renderStatus(toSafe(state), PLAIN).at(-1)).toBe(
      "着手しない理由  更新の準備のため、新しい作業の開始を止めています",
    );
  });

  test("says the hold before another reason that was recorded earlier", () => {
    const state = withAutoRun({
      idleReason: "usage_limited",
      usageLimitEndsAt: "2026-12-07T06:00:00.000Z",
      hold: { until: "2026-12-07T06:00:00.000Z" },
    });

    expect(renderStatus(toSafe(state), PLAIN).at(-1)).toBe(
      "着手しない理由  更新の準備のため、新しい作業の開始を止めています",
    );
  });

  test("lists what needs the user, as the browser notification says it", () => {
    const state = withAutoRun({
      idleReason: "gh_not_logged_in",
      attention: [
        {
          key: "idle:gh_not_logged_in",
          kind: "start_blocked",
          reason: "gh_not_logged_in",
        },
        {
          key: "paused:run-1",
          kind: "decision_needed",
          reason: "ci_files_changed",
          workItemId: "w1",
          title: "ログインを直す",
        },
      ],
    });

    expect(renderStatus(toSafe(state), PLAIN).slice(-6)).toEqual([
      "",
      "人の出番",
      "  gh にログインしてください",
      "    自動進行が止まっています",
      "  ワークフローの変更を確かめてください",
      "    ログインを直す",
    ]);
  });

  test("lists a change of the Issue with the name of the item", () => {
    const state = factory({
      attention: [
        {
          key: "issue_changed:w1",
          kind: "issue_changed",
          workItemId: "w1",
          title: "ログインを直す",
          bodyEdited: false,
          newComments: 3,
        },
      ],
    });

    expect(renderStatus(toSafe(state), PLAIN).slice(-3)).toEqual([
      "人の出番",
      "  元の Issue に新しいコメントが3件あります",
      "    ログインを直す",
    ]);
  });

  test("lists a pull request that conflicts with the name of the item", () => {
    const state = factory({
      attention: [
        {
          key: "pull_request_conflicting:run-1",
          kind: "pull_request_conflicting",
          workItemId: "w1",
          title: "ログインを直す",
        },
      ],
    });

    expect(renderStatus(toSafe(state), PLAIN).slice(-3)).toEqual([
      "人の出番",
      "  PR が既定のブランチと衝突しています",
      "    ログインを直す",
    ]);
  });

  test("lists a stop that waits for input with the name of the item", () => {
    const state = factory({
      attention: [
        {
          key: "input:input-1",
          kind: "input_needed",
          workItemId: "w1",
          title: "ログインを直す",
        },
      ],
    });

    expect(renderStatus(toSafe(state), PLAIN).slice(-3)).toEqual([
      "人の出番",
      "  作業が止まり入力を待っています",
      "    ログインを直す",
    ]);
  });

  test("does not repeat the idle reason that is among what needs the user", () => {
    const state = withAutoRun({
      idleReason: "gh_not_logged_in",
      attention: [
        {
          key: "idle:gh_not_logged_in",
          kind: "start_blocked",
          reason: "gh_not_logged_in",
        },
      ],
    });

    expect(
      renderStatus(toSafe(state), PLAIN).some((line) =>
        line.includes("着手しない理由"),
      ),
    ).toBe(false);
  });

  test("removes control characters from the titles", () => {
    const state = factory({
      attention: [
        {
          key: "paused:run-1",
          kind: "decision_needed",
          reason: "ci_files_changed",
          workItemId: "w1",
          title: "a\u001b[2Jb",
        },
      ],
    });

    expect(renderStatus(toSafe(state), PLAIN).at(-1)).toBe("    a[2Jb");
  });

  test("dims the labels when color is on", () => {
    const state = factory();

    const [first] = renderStatus(toSafe(state), {
      ...PLAIN,
      style: createStyle(true),
    });

    expect(first).toContain("\u001b[2m自動進行\u001b[22m");
  });
});
