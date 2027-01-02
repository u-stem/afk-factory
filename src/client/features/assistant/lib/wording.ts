// 答えの周りに出す文。画面の決まりの SSOT は docs/ui/assistant.md である。

import type {
  Exchange,
  Outcome,
  Refusal,
  ToolUse,
  UnsentReason,
} from "@/client/features/assistant/lib/conversation";
import { formatReleaseTime } from "@/shared/date-format";
import { workItemRef } from "@/shared/work-item-ref";

/** 答えの下に出す、途中で終わった理由。`link` があれば、文の下にリンクを置く。 */
export type OutcomeNote = {
  readonly text: string;
  readonly link?: "work_settings";
};

const FAILURE_TEXTS = {
  timed_out: "時間の上限に達したので、途中で終わりました。",
  budget_exceeded: "1問の金額の上限に達したので、途中で終わりました。",
  usage_limited: "利用の上限に達したので、途中で終わりました。",
  failed: "答えを作る途中で失敗しました。",
  cut: "接続が切れたので、途中で終わりました。",
} as const;

const UNSENT_TEXTS = {
  invalid: "質問を受け付けられませんでした。",
  network: "サーバーに届きませんでした。",
  server: "サーバーで失敗しました。",
} as const satisfies Record<UnsentReason, string>;

const REFUSAL_TEXTS = {
  not_logged_in: "Claude にログインしていないので、答えられません。",
  codex_not_logged_in: "Codex のログインを確認できないので、答えられません。",
  held: "更新の準備のため、質問を受けていません。少ししてから、もう一度聞いてください。",
  assistant_busy:
    "ほかの質問に回答しています。終わってから、もう一度質問してください。",
} as const;

function refusalNote(refusal: Refusal, now: Date): OutcomeNote {
  if (refusal.reason === "usage_limited") {
    const until = formatReleaseTime(new Date(refusal.untilMs), now);
    return {
      text: `利用の上限に達しています。${until} を過ぎると、また聞けます。`,
    };
  }
  const text = REFUSAL_TEXTS[refusal.reason];
  return refusal.reason === "not_logged_in" ||
    refusal.reason === "codex_not_logged_in"
    ? { text, link: "work_settings" }
    : { text };
}

/**
 * 答え終わらなかった往復に出す文を決める。
 *
 * @param outcome 往復の様子。
 * @param now 今の時刻。解ける時刻の書き方(今日か)に使う。
 * @returns 答えている間と、答え終えたときは null。
 */
export function outcomeNote(outcome: Outcome, now: Date): OutcomeNote | null {
  switch (outcome.kind) {
    case "answering":
    case "done":
      return null;
    case "stopped":
      return { text: "途中で止めました。" };
    case "failed":
      return { text: FAILURE_TEXTS[outcome.reason] };
    case "refused":
      return refusalNote(outcome.refusal, now);
    case "unsent":
      return { text: UNSENT_TEXTS[outcome.reason] };
  }
}

/**
 * 最初の文字が届くまでの間に出す文を決める。
 *
 * @param tool 引いている道具。引いていなければ null。
 */
export function activityText(tool: ToolUse | null): string {
  if (tool === null) return "考えています";
  if (tool.tool !== "read_work_item") return "文書を探しています";
  return tool.number === null
    ? "タスクを読んでいます"
    : `${workItemRef(tool.number)} を読んでいます`;
}

// Markdown の印を除いた、読み上げる文。印を「アスタリスク」などと読ませないためで、描く形には使わない。
function plainText(markdown: string): string {
  return markdown
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/^\s*(?:#{1,6}|```\w*)\s*/gm, "")
    .replace(/\*\*|__|`/g, "");
}

/**
 * 読み上げの領域に置く文を決める。
 *
 * 文字が届くたびには読み上げない。待っている間は、していることを、終わったら、答えの全文か、終わった理由を伝える。
 *
 * @param exchange 最後の往復。まだなければ undefined。
 * @param now 今の時刻。
 * @returns 読み上げる文。伝えることがなければ空。
 */
export function spokenText(exchange: Exchange | undefined, now: Date): string {
  if (exchange === undefined) return "";
  const { outcome, answer, tool } = exchange;
  if (outcome.kind === "answering") {
    return answer === "" ? activityText(tool) : "";
  }
  // 答え終えた往復は、理由の文を持たない。
  const note = outcomeNote(outcome, now);
  return note === null ? plainText(answer) : note.text;
}
