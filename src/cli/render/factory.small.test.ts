import { describe, expect, test } from "bun:test";

import type { RenderEnv } from "@/cli/context";
import { factory, NOW, TIME_ZONE } from "@/cli/fakes.test-support";
import { toSafe } from "@/cli/lib/safe";
import { createStyle } from "@/cli/lib/style";
import { displayWidth } from "@/cli/lib/text";
import { renderStatus } from "@/cli/render/factory";
import type { Factory } from "@/shared/api-types";

const PLAIN: RenderEnv = {
  style: createStyle(false),
  width: undefined,
  now: NOW,
  timeZone: TIME_ZONE,
};

// 端末に出すときの装飾。色は切って、印だけを付ける。
const MARKED: RenderEnv = { ...PLAIN, style: createStyle(false, true) };

// サーバーが返すログインのコマンドの形。ログインのフォルダを指定して、`claude auth login` を動かす。
const LOGIN_COMMAND =
  "CLAUDE_CONFIG_DIR=/Users/example/.local/share/afktory/claude claude auth login";

function withAutoRun(overrides: Partial<Factory>): Factory {
  const base = factory(overrides);
  return { ...base, settings: { ...base.settings, autoRun: true } };
}

function render(state: Factory, env: RenderEnv = PLAIN): string[] {
  return renderStatus(toSafe(state), env);
}

const INPUT_NEEDED = {
  key: "input:input-1",
  kind: "input_needed",
  workItemId: "w1",
  workItemNumber: 1,
  title: "ログインを直す",
} as const;

const GATE_REVIEW = {
  key: "paused:run-2",
  kind: "decision_needed",
  reason: "design_review",
  workItemId: "w2",
  workItemNumber: 1,
  title: "設計を確認",
} as const;

const CI_REVIEW = {
  key: "paused:run-3",
  kind: "decision_needed",
  reason: "ci_files_changed",
  workItemId: "w3",
  workItemNumber: 1,
  title: "ワークフローを直す",
} as const;

const CUT_OFF = {
  key: "paused:run-4",
  kind: "decision_needed",
  reason: "factory_stopped",
  workItemId: "w4",
  workItemNumber: 1,
  title: "途切れた実行",
} as const;

describe("renderStatus", () => {
  test("names the factory and its version first", () => {
    expect(render(withAutoRun({})).slice(0, 2)).toEqual([
      "  afktory  v0.2.0",
      "",
    ]);
  });

  test("names the short commit when the version has no tag", () => {
    const state = withAutoRun({
      version: {
        tag: null,
        commit: "cb88c214e5d7a3b0f1c2d3e4f5a6b7c8d9e0f1a2",
      },
    });

    expect(render(state)[0]).toBe("  afktory  cb88c21");
  });

  test("names only the factory when the version has an unexpected shape", () => {
    const state = withAutoRun({
      version: { tag: "<script>", commit: "not a commit" },
    });

    expect(render(state)[0]).toBe("  afktory");
  });

  test("names only the factory when the version is not known", () => {
    const state = withAutoRun({ version: { tag: null, commit: null } });

    expect(render(state)[0]).toBe("  afktory");
  });

  test("dims the version and makes the name bold when color is on", () => {
    const [first] = render(factory(), { ...PLAIN, style: createStyle(true) });

    expect(first).toBe(
      "  \u001b[1mafktory\u001b[22m  \u001b[2mv0.2.0\u001b[22m",
    );
  });

  test("says the factory runs with the arrow mark", () => {
    const state = withAutoRun({ running: true });

    expect(render(state, MARKED)[2]).toBe("  › 動いています");
  });

  test("says the factory rests with the dash mark", () => {
    const state = withAutoRun({ idleReason: "nothing_to_start" });

    expect(render(state, MARKED)[2]).toBe(
      "  - 休んでいます  着手できるタスクはありません",
    );
  });

  test("says that new work waits for an automatic update while the factory runs", () => {
    const state = withAutoRun({
      running: true,
      idleReason: "update_pending",
      update: {
        kind: "available",
        tag: "v0.69.0",
        blocker: null,
        automatic: true,
      },
    });

    expect(render(state)[2]).toBe(
      "  動いています  新しいバージョン（v0.69.0）に更新するため、動いている作業が終わるまで着手を控えています",
    );
  });

  test("says that asked work waits for an automatic update while auto run is off", () => {
    const state = factory({
      running: true,
      idleReason: "update_pending",
      update: {
        kind: "available",
        tag: "v0.69.0",
        blocker: null,
        automatic: true,
      },
    });

    expect(render(state)[2]).toBe(
      "  動いています  新しいバージョン（v0.69.0）に更新するため、動いている作業が終わるまで着手を控えています",
    );
  });

  test("says nothing about why while the factory runs and its slots are full", () => {
    const state = withAutoRun({ running: true, idleReason: "busy" });

    expect(render(state)[2]).toBe("  動いています");
  });

  test("leaves the marks out when the output is not a terminal", () => {
    const state = withAutoRun({ running: true });

    expect(render(state)[2]).toBe("  動いています");
  });

  test("says nothing about why when the factory rests before it looked", () => {
    expect(render(withAutoRun({}))[2]).toBe("  休んでいます");
  });

  test("says that nothing starts while auto run is off and the factory rests", () => {
    expect(render(factory())[2]).toBe(
      "  休んでいます  自動進行が無効のため着手されません",
    );
  });

  test("does not say that nothing starts while the factory runs with auto run off", () => {
    expect(render(factory({ running: true }))[2]).toBe("  動いています");
  });

  test("lists the state of the factory below the state line", () => {
    const state = withAutoRun({ running: true });

    expect(render(state).slice(3)).toEqual([
      "",
      "    自動進行  有効",
      "    ログイン  ログインしています（期限: 12月27日）",
    ]);
  });

  test("lists the counts that are not zero", () => {
    const state = withAutoRun({
      running: true,
      inReviewCount: 2,
      pausedCount: 1,
      awaitingInputCount: 3,
      gateReviewCount: 4,
    });

    expect(render(state).slice(6)).toEqual([
      "    PR の確認待ち         2件",
      "    入力待ち              3件",
      "    要件と設計の確認待ち  4件",
      "    一時停止              1件",
    ]);
  });

  test("marks the counts that wait for the user, but not the pauses", () => {
    const state = withAutoRun({
      running: true,
      inReviewCount: 1,
      awaitingInputCount: 1,
      gateReviewCount: 1,
      pausedCount: 1,
    });

    expect(
      render(state, MARKED)
        .slice(6)
        .map((line) => line.slice(0, 4)),
    ).toEqual(["  ! ", "  ! ", "  ! ", "    "]);
  });

  test("leaves out a count that is zero", () => {
    const lines = render(withAutoRun({ running: true, inReviewCount: 1 }));

    expect(lines.some((line) => line.includes("0件"))).toBe(false);
  });

  test("says why the factory does not start while it waits", () => {
    const state = withAutoRun({
      idleReason: "usage_limited",
      usageLimitEndsAt: "2026-12-07T06:00:00.000Z",
    });

    expect(render(state)[2]).toBe(
      "  休んでいます  利用の上限に達しました。15:00 に再開します。",
    );
  });

  test("says why the factory does not start while it also runs", () => {
    const state = withAutoRun({
      running: true,
      idleReason: "usage_limited",
      usageLimitEndsAt: "2026-12-07T06:00:00.000Z",
    });

    expect(render(state)[2]).toBe(
      "  動いています  利用の上限に達しました。15:00 に再開します。",
    );
  });

  test("says that new work is held for an update", () => {
    const state = withAutoRun({
      idleReason: "held",
      hold: { until: "2026-12-07T06:00:00.000Z" },
    });

    expect(render(state)[2]).toBe(
      "  休んでいます  更新の準備のため、新しい作業の開始を止めています",
    );
  });

  test("says the hold even when auto run is off", () => {
    const base = factory({ hold: { until: "2026-12-07T06:00:00.000Z" } });
    const state = { ...base, settings: { ...base.settings, autoRun: false } };

    expect(render(state)[2]).toBe(
      "  休んでいます  更新の準備のため、新しい作業の開始を止めています",
    );
  });

  test("says the hold before another reason that was recorded earlier", () => {
    const state = withAutoRun({
      idleReason: "usage_limited",
      usageLimitEndsAt: "2026-12-07T06:00:00.000Z",
      hold: { until: "2026-12-07T06:00:00.000Z" },
    });

    expect(render(state)[2]).toBe(
      "  休んでいます  更新の準備のため、新しい作業の開始を止めています",
    );
  });

  test("moves the reason to the next line when it does not fit the width", () => {
    const state = withAutoRun({
      idleReason: "held",
      hold: { until: "2026-12-07T06:00:00.000Z" },
    });

    expect(render(state, { ...PLAIN, width: 40 }).slice(2, 6)).toEqual([
      "  休んでいます",
      "    更新の準備のため、新しい作業の開始を",
      "    止めています",
      "",
    ]);
  });

  test("dims the reason when color is on", () => {
    const state = withAutoRun({ idleReason: "nothing_to_start" });

    expect(render(state, { ...PLAIN, style: createStyle(true) })[2]).toBe(
      "  \u001b[2m-\u001b[22m \u001b[1m休んでいます\u001b[22m  \u001b[2m着手できるタスクはありません\u001b[22m",
    );
  });
});

describe("renderStatus: what needs the user", () => {
  const needing = withAutoRun({
    running: true,
    idleReason: "gh_not_logged_in",
    attention: [
      {
        key: "idle:gh_not_logged_in",
        kind: "start_blocked",
        reason: "gh_not_logged_in",
      },
      CI_REVIEW,
    ],
  });

  test("counts what needs the user under the state line", () => {
    expect(render(needing, MARKED)[3]).toBe("  ! 対応が必要なもの: 2件");
  });

  test("lists what needs the user, as the browser notification says it", () => {
    expect(render(needing).slice(3, 11)).toEqual([
      "  対応が必要なもの: 2件",
      "",
      "    gh にログインしてください",
      "    自動進行が止まっています",
      "",
      "    ワークフローの変更を確認してください",
      "    AFK-1 ワークフローを直す",
      "",
    ]);
  });

  test("dims the item that waits and leaves the sentence of the title plain", () => {
    const lines = render(needing, { ...PLAIN, style: createStyle(true) });

    expect(lines.slice(8, 10)).toEqual([
      "    ワークフローの変更を確認してください",
      "    \u001b[2mAFK-1 ワークフローを直す\u001b[22m",
    ]);
  });

  test("tells a surge of internal errors with its start in the time zone of the terminal", () => {
    const state = factory({
      attention: [
        {
          key: "internal_error_surge:1",
          kind: "internal_error_surge",
          startedAt: "2026-12-04T06:04:00.000Z",
        },
      ],
    });

    expect(render(state).slice(3, 7)).toEqual([
      "  対応が必要なもの: 1件",
      "",
      "    内部エラーが急に増えています",
      "    12月4日 15:04 から増えています。統計の「失敗」で内訳を見られます。",
    ]);
  });

  test("does not list anything when nobody is needed", () => {
    const lines = render(withAutoRun({ running: true }));

    expect(lines.some((line) => line.includes("対応が必要なもの"))).toBe(false);
  });

  test("lists a change of the Issue with the name of the item", () => {
    const state = factory({
      attention: [
        {
          key: "issue_changed:w1",
          kind: "issue_changed",
          workItemId: "w1",
          workItemNumber: 1,
          title: "ログインを直す",
          bodyEdited: false,
          newComments: 3,
        },
      ],
    });

    expect(render(state).slice(4, 7)).toEqual([
      "",
      "    元の Issue に新しいコメントが3件あります",
      "    AFK-1 ログインを直す",
    ]);
  });

  test("lists a pull request that conflicts with the name of the item", () => {
    const state = factory({
      attention: [
        {
          key: "pull_request_conflicting:run-1",
          kind: "pull_request_conflicting",
          workItemId: "w1",
          workItemNumber: 1,
          title: "ログインを直す",
        },
      ],
    });

    expect(render(state).slice(5, 7)).toEqual([
      "    PR が既定のブランチと衝突しています",
      "    AFK-1 ログインを直す",
    ]);
  });

  test("lists a stop that waits for input with the name of the item", () => {
    const state = factory({ attention: [INPUT_NEEDED] });

    expect(render(state).slice(5, 7)).toEqual([
      "    作業が止まり入力を待っています",
      "    AFK-1 ログインを直す",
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

    expect(render(state)[2]).toBe("  休んでいます");
  });

  test("wraps a title that does not fit the width", () => {
    const state = factory({
      attention: [{ ...INPUT_NEEDED, title: "あ".repeat(30) }],
    });

    const lines = render(state, { ...PLAIN, width: 30 });

    expect(lines.filter((line) => displayWidth(line) > 30)).toEqual([]);
  });

  test("removes control characters from the titles", () => {
    const state = factory({
      attention: [{ ...INPUT_NEEDED, title: "a\u001b[2Jb" }],
    });

    expect(render(state)[6]).toBe("    AFK-1 a[2Jb");
  });
});

describe("renderStatus: the number of an item", () => {
  test("puts the number before the name of the item", () => {
    const state = factory({
      attention: [{ ...INPUT_NEEDED, workItemNumber: 84 }],
    });

    expect(render(state)[6]).toBe("    AFK-84 ログインを直す");
  });

  test("leaves the number out for a failure that repeats", () => {
    const state = factory({
      attention: [
        {
          key: "failures:run-1",
          kind: "repeated_failure",
          failureKind: "checks_failed",
          stopped: false,
          workItemId: "w1",
          title: "ログインを直す",
          workItemNumber: 84,
        },
      ],
    });

    expect(render(state)[6]).not.toContain("AFK-84");
  });
});

describe("renderStatus: entries with the same title", () => {
  const input = (number: number, title: string) =>
    ({
      key: `input:${number}`,
      kind: "input_needed",
      workItemId: `w${number}`,
      workItemNumber: number,
      title,
    }) as const;
  const conflict = (number: number, title: string) =>
    ({
      key: `pull_request_conflicting:${number}`,
      kind: "pull_request_conflicting",
      workItemId: `w${number}`,
      workItemNumber: number,
      title,
    }) as const;

  test("writes the title once and one line for each entry", () => {
    const state = factory({
      attention: [input(15, "a"), input(16, "b"), input(17, "c")],
    });

    expect(render(state).slice(4)).toEqual([
      "",
      "    作業が止まり入力を待っています",
      "    AFK-15 a",
      "    AFK-16 b",
      "    AFK-17 c",
      "",
      "    自動進行  無効",
      "    ログイン  ログインしています（期限: 12月27日）",
    ]);
  });

  test("counts every entry in the heading", () => {
    const state = factory({
      attention: [input(15, "a"), input(16, "b"), input(17, "c")],
    });

    expect(render(state)[3]).toBe("  対応が必要なもの: 3件");
  });

  test("keeps the order of the first entry of each group and the order inside a group", () => {
    const state = factory({
      attention: [
        input(1, "a"),
        conflict(2, "b"),
        input(3, "c"),
        conflict(4, "d"),
      ],
    });

    expect(render(state).slice(6, 14)).toEqual([
      "    AFK-1 a",
      "    AFK-3 c",
      "",
      "    PR が既定のブランチと衝突しています",
      "    AFK-2 b",
      "    AFK-4 d",
      "",
      "    自動進行  無効",
    ]);
  });

  test("writes the same body only once in a group", () => {
    const repeated = (id: string) =>
      ({
        key: `failures:${id}`,
        kind: "repeated_failure",
        failureKind: "checks_failed",
        stopped: false,
        workItemId: id,
        workItemNumber: 1,
        title: id,
      }) as const;
    const state = factory({ attention: [repeated("a"), repeated("b")] });

    expect(render(state).slice(4, 8)).toEqual([
      "",
      "    直近2回の実行が同じ理由で失敗しました",
      "    検証が通りませんでした",
      "",
    ]);
  });

  test("lines up the rest of a long name after the number", () => {
    const state = factory({ attention: [input(15, "あ".repeat(20))] });

    const lines = render(state, { ...PLAIN, width: 30 });
    const at = lines.findIndex((line) => line.includes("AFK-15"));

    expect(lines.slice(at, at + 2)).toEqual([
      "    AFK-15 あああああああああ",
      "           あああああああああ",
    ]);
  });
});

describe("renderStatus: counts that the list already says", () => {
  test("leaves out the stops that wait for input when each one is listed", () => {
    const state = withAutoRun({
      awaitingInputCount: 1,
      attention: [INPUT_NEEDED],
    });

    expect(render(state).some((line) => line.includes("入力待ち  "))).toBe(
      false,
    );
  });

  test("keeps the stops that wait for input when the list does not say all of them", () => {
    const state = withAutoRun({
      awaitingInputCount: 2,
      attention: [INPUT_NEEDED],
    });

    expect(render(state).at(-1)).toBe("    入力待ち  2件");
  });

  test("leaves out the designs that wait for a check when each one is listed", () => {
    const state = withAutoRun({
      gateReviewCount: 1,
      pausedCount: 1,
      attention: [GATE_REVIEW],
    });

    expect(render(state).at(-1)).toBe(
      "    ログイン  ログインしています（期限: 12月27日）",
    );
  });

  test("keeps the run that was cut off among the pauses, as the list does", () => {
    const state = withAutoRun({
      pausedCount: 3,
      attention: [CUT_OFF, GATE_REVIEW],
    });

    expect(render(state).at(-1)).toBe("    一時停止  2件");
  });

  test("leaves out the pauses when each one is listed", () => {
    const state = withAutoRun({ pausedCount: 1, attention: [CUT_OFF] });

    expect(render(state).at(-1)).toBe(
      "    ログイン  ログインしています（期限: 12月27日）",
    );
  });

  test("keeps the pauses that do not wait for a decision", () => {
    const state = withAutoRun({
      pausedCount: 2,
      attention: [CI_REVIEW],
    });

    expect(render(state).at(-1)).toBe("    一時停止  1件");
  });

  test("keeps the pull requests that wait for a check", () => {
    const state = withAutoRun({
      inReviewCount: 1,
      attention: [INPUT_NEEDED],
    });

    expect(render(state).at(-1)).toBe("    PR の確認待ち  1件");
  });
});

describe("renderStatus: the login", () => {
  const ABOUT_TO_EXPIRE = {
    loggedIn: true,
    expiresAt: "2026-12-10T00:00:00.000Z",
    command: LOGIN_COMMAND,
  };

  test("marks a login that is about to expire", () => {
    const lines = render(withAutoRun({ login: ABOUT_TO_EXPIRE }), MARKED);

    expect(lines.slice(5, 7)).toEqual([
      "  ! ログイン  ログインの期限が 12月10日 に切れます",
      `    ${LOGIN_COMMAND}`,
    ]);
  });

  test("marks a login that has expired", () => {
    const login = { ...ABOUT_TO_EXPIRE, expiresAt: "2026-12-06T00:00:00.000Z" };

    expect(render(withAutoRun({ login }), MARKED)[5]).toBe(
      "  ✗ ログイン  ログインの期限が切れました",
    );
  });

  test("marks a login that is not there", () => {
    const login = {
      loggedIn: false,
      expiresAt: null,
      command: LOGIN_COMMAND,
    };

    expect(render(withAutoRun({ login }), MARKED)[5]).toBe(
      "  ✗ ログイン  ログインしていません",
    );
  });

  test("shows the login of codex while one of its models is chosen", () => {
    const codexLogin = {
      state: "logged_in",
      command: "codex login",
    } as const;

    expect(render(withAutoRun({ codexLogin }))).toContain(
      "    Codex のログイン  ログインしています",
    );
  });

  // `codexLogin` の欄を持たない古いサーバーの応答。
  test("shows no login of codex for an older server", () => {
    const factory = withAutoRun({});
    Reflect.deleteProperty(factory, "codexLogin");

    expect(render(factory).join("\n")).not.toContain("Codex");
  });

  test("tells how to log in to codex", () => {
    const command = "CODEX_HOME=/data/codex codex login";

    expect(
      render(
        withAutoRun({ codexLogin: { state: "logged_out", command } }),
        MARKED,
      )
        .slice(6)
        .map((line) => line.trim()),
    ).toEqual(["✗ Codex のログイン  ログインしていません", command]);
  });

  test.each([
    ["missing", "codex が見つかりません。"],
    ["unread", "ログインを確認できません。"],
  ] as const)(
    "gives no command for what a login does not solve (%s)",
    (state, sentence) => {
      const text = render(
        withAutoRun({ codexLogin: { state, command: "codex login" } }),
        MARKED,
      ).join("\n");

      expect([
        text.includes(`✗ Codex のログイン  ${sentence}`),
        text.includes("codex login"),
      ]).toEqual([true, false]);
    },
  );

  test("does not mark a login that is fine", () => {
    expect(render(withAutoRun({}), MARKED)[5]).toBe(
      "    ログイン  ログインしています（期限: 12月27日）",
    );
  });

  test("keeps the sentence of the login when the output is not a terminal", () => {
    const login = {
      loggedIn: false,
      expiresAt: null,
      command: LOGIN_COMMAND,
    };

    expect(render(withAutoRun({ login }))[5]).toBe(
      "    ログイン  ログインしていません",
    );
  });

  test("paints the command to log in cyan when color is on", () => {
    const login = {
      loggedIn: false,
      expiresAt: null,
      command: LOGIN_COMMAND,
    };

    const lines = render(withAutoRun({ login }), {
      ...PLAIN,
      style: createStyle(true),
    });

    expect(lines[6]).toBe(`    \u001b[36m${LOGIN_COMMAND}\u001b[39m`);
  });

  test("dims the labels when color is on", () => {
    const [first] = render(factory({ running: true }), {
      ...PLAIN,
      style: createStyle(true),
    }).slice(4);

    expect(first).toBe("    \u001b[2m自動進行\u001b[22m  無効");
  });

  test("keeps every line within the width by wrapping a long sentence", () => {
    const lines = render(withAutoRun({}), { ...PLAIN, width: 30 });

    expect(lines.filter((line) => displayWidth(line) > 30)).toEqual([]);
  });

  test("starts the rest of a wrapped sentence under its own column", () => {
    const lines = render(withAutoRun({}), { ...PLAIN, width: 30 });

    expect(lines[6]?.startsWith(" ".repeat(14))).toBe(true);
  });
});
