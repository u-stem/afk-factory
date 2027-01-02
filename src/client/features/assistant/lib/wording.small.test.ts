import { describe, expect, test } from "bun:test";

import type {
  Exchange,
  Outcome,
} from "@/client/features/assistant/lib/conversation";
import {
  activityText,
  outcomeNote,
  spokenText,
} from "@/client/features/assistant/lib/wording";

const NOW = new Date(2026, 11, 23, 9, 0);

const exchange = (changes: Partial<Exchange>): Exchange => ({
  id: 1,
  question: "q",
  answer: "",
  tool: null,
  outcome: { kind: "answering" },
  ...changes,
});

describe("outcomeNote", () => {
  test.each([
    ["answering", { kind: "answering" }],
    ["done", { kind: "done", sources: [] }],
  ] as const satisfies readonly (readonly [string, Outcome])[])(
    "has nothing to say (%s)",
    (_case, outcome) => {
      expect(outcomeNote(outcome, NOW)).toBeNull();
    },
  );

  test.each([
    [{ kind: "stopped" }, "途中で止めました"],
    [{ kind: "failed", reason: "timed_out" }, "時間の上限"],
    [{ kind: "failed", reason: "budget_exceeded" }, "金額の上限"],
    [{ kind: "failed", reason: "usage_limited" }, "利用の上限"],
    [{ kind: "failed", reason: "failed" }, "失敗しました"],
    [{ kind: "failed", reason: "cut" }, "接続が切れた"],
    [{ kind: "unsent", reason: "invalid" }, "受け付けられません"],
    [{ kind: "unsent", reason: "network" }, "届きません"],
    [{ kind: "unsent", reason: "server" }, "サーバーで失敗"],
    [{ kind: "refused", refusal: { reason: "held" } }, "更新の準備"],
    [{ kind: "refused", refusal: { reason: "assistant_busy" } }, "ほかの質問"],
  ] as const satisfies readonly (readonly [Outcome, string])[])(
    "says why it ended (%o)",
    (outcome, words) => {
      expect(outcomeNote(outcome, NOW)?.text).toContain(words);
    },
  );

  test("says when the usage limit ends", () => {
    const untilMs = new Date(2026, 11, 23, 15, 0).getTime();
    const note = outcomeNote(
      { kind: "refused", refusal: { reason: "usage_limited", untilMs } },
      NOW,
    );

    expect(note?.text).toContain("15:00 を過ぎると");
  });

  test.each(["not_logged_in", "codex_not_logged_in"] as const)(
    "leads to the agent settings when refused with %s",
    (reason) => {
      const note = outcomeNote({ kind: "refused", refusal: { reason } }, NOW);

      expect(note?.link).toBe("work_settings");
    },
  );
});

describe("activityText", () => {
  test.each([
    [null, "考えています"],
    [{ tool: "search_docs" }, "文書を探しています"],
    [{ tool: "read_doc" }, "文書を探しています"],
    [{ tool: "read_work_item", number: 9 }, "AFK-9 を読んでいます"],
    [{ tool: "read_work_item", number: null }, "タスクを読んでいます"],
  ] as const)("says what is being done (%o)", (tool, words) => {
    expect(activityText(tool)).toBe(words);
  });
});

describe("spokenText", () => {
  test("is empty before anything is asked", () => {
    expect(spokenText(undefined, NOW)).toBe("");
  });

  test("says what is being done before the first character", () => {
    expect(spokenText(exchange({}), NOW)).toBe("考えています");
  });

  test("says nothing while the text is arriving", () => {
    expect(spokenText(exchange({ answer: "途中" }), NOW)).toBe("");
  });

  test("reads the whole answer without the marks of Markdown", () => {
    const answer = "## 手順\n**設定**の[通知](/docs/x)で `入` にします。";
    const done = exchange({
      answer,
      outcome: { kind: "done", sources: [] },
    });

    expect(spokenText(done, NOW)).toBe("手順\n設定の通知で 入 にします。");
  });

  test("says why the answer ended early", () => {
    const stopped = exchange({ answer: "a", outcome: { kind: "stopped" } });

    expect(spokenText(stopped, NOW)).toBe("途中で止めました。");
  });
});
