// アシスタントとの会話の状態と、その変わり方。画面の部品にも、通信にも触らない。
// 型は、流れの1行(サーバーの `AssistantStreamEvent`)に合わせる。合わせているかは、`api/answer-stream.ts` が型で確かめる。

import {
  ASSISTANT_TURN_TEXT_MAX_LENGTH,
  ASSISTANT_TURNS_MAX,
} from "@/shared/server-limits";

/** エージェントが引いている道具。 */
export type ToolUse =
  | { readonly tool: "search_docs" | "read_doc" }
  | { readonly tool: "read_work_item"; readonly number: number | null };

/** 答えの根拠。 */
export type AnswerSource =
  | {
      readonly type: "doc";
      readonly page: string;
      readonly heading: string | null;
    }
  | {
      readonly type: "work_item";
      readonly number: number;
      readonly id: string;
      readonly title: string;
    };

/** 答えが途中で終わった理由。サーバーが知らせるもの。 */
type FailureReason =
  "timed_out" | "budget_exceeded" | "usage_limited" | "failed";

/** 答えの途中で起きること。 */
export type AnswerEvent =
  | { readonly type: "text"; readonly text: string }
  | { readonly type: "reset" }
  | ({ readonly type: "tool" } & ToolUse)
  | { readonly type: "done"; readonly sources: readonly AnswerSource[] }
  | { readonly type: "failed"; readonly reason: FailureReason };

/** サーバーが、エージェントを起こさずに断った理由。`untilMs` は、利用の上限が解ける時刻(UTC のミリ秒)。 */
export type Refusal =
  | {
      readonly reason:
        "not_logged_in" | "codex_not_logged_in" | "held" | "assistant_busy";
    }
  | { readonly reason: "usage_limited"; readonly untilMs: number };

/** 質問が、答えの流れまで進めなかった理由。`invalid` は 400、`network` は通信の失敗、`server` はそれ以外。 */
export type UnsentReason = "invalid" | "network" | "server";

/** 1つの往復の、今の様子。`cut` は、`done` も `failed` も届かずに、流れが終わったこと。 */
export type Outcome =
  | { readonly kind: "answering" }
  | { readonly kind: "done"; readonly sources: readonly AnswerSource[] }
  | { readonly kind: "stopped" }
  | { readonly kind: "failed"; readonly reason: FailureReason | "cut" }
  | { readonly kind: "refused"; readonly refusal: Refusal }
  | { readonly kind: "unsent"; readonly reason: UnsentReason };

/** 1つの質問と、その答え。 */
export type Exchange = {
  /** 会話の中で重ならない番号。届いた出来事が、どの往復のものかを見分ける。 */
  readonly id: number;
  readonly question: string;
  /** 届いた所までの答え。 */
  readonly answer: string;
  /** 引いている道具。引いていなければ null。 */
  readonly tool: ToolUse | null;
  readonly outcome: Outcome;
};

/** 会話。古い順。 */
export type Conversation = readonly Exchange[];

/** 会話の変わり方。`end` は、流れの外で往復を終わらせる(止める、断られる、切れる、届かない)。 */
export type ConversationAction =
  | {
      readonly type: "ask";
      readonly id: number;
      readonly question: string;
    }
  | { readonly type: "retry"; readonly id: number }
  | {
      readonly type: "event";
      readonly id: number;
      readonly event: AnswerEvent;
    }
  | {
      readonly type: "end";
      readonly id: number;
      readonly outcome: Exclude<Outcome, { kind: "answering" | "done" }>;
    }
  | { readonly type: "clear" };

/** 今までの会話の1往復。サーバーへ送る形。 */
export type Turn = { readonly question: string; readonly answer: string };

/** 途中で終わった答えに添える文。エージェントが、続きを聞かれたときに分かるようにする。 */
export const UNFINISHED_ANSWER_MARK = "\n\n（この答えは途中で終わりました）";

/**
 * 答えている最中の往復を返す。
 *
 * @param conversation 会話。
 * @returns 最後の往復が答えている最中なら、それ。ほかは undefined。
 */
export function answeringOf(conversation: Conversation): Exchange | undefined {
  const last = conversation.at(-1);
  return last?.outcome.kind === "answering" ? last : undefined;
}

/**
 * 画面を自分で読み込み直すと、失うものがあるかを答える。
 *
 * 終わった会話は、枠を開いているときだけ数える。離席の幕の間は、枠が DOM から外れ、開いたダイアログとしては数えられないため。
 *
 * @param state 枠が開いているか、打ちかけの質問、会話。
 */
export function losesOnReload(state: {
  readonly open: boolean;
  readonly draft: string;
  readonly conversation: Conversation;
}): boolean {
  return (
    state.draft.trim() !== "" ||
    answeringOf(state.conversation) !== undefined ||
    (state.open && state.conversation.length > 0)
  );
}

/**
 * 「もう一度聞く」を出せる往復を返す。
 *
 * 最後の往復が、答え終わらずに終わったときだけである。前の往復を聞き直すと、会話の順が崩れるため。
 *
 * @param conversation 会話。
 */
export function retryableOf(conversation: Conversation): Exchange | undefined {
  const last = conversation.at(-1);
  if (last === undefined) return undefined;
  const { kind } = last.outcome;
  return kind === "answering" || kind === "done" ? undefined : last;
}

function started(id: number, question: string): Exchange {
  return {
    id,
    question,
    answer: "",
    tool: null,
    outcome: { kind: "answering" },
  };
}

function received(exchange: Exchange, event: AnswerEvent): Exchange {
  switch (event.type) {
    case "text":
      return { ...exchange, answer: exchange.answer + event.text, tool: null };
    case "reset":
      return { ...exchange, answer: "", tool: null };
    case "tool":
      return { ...exchange, tool: event };
    case "done":
      return {
        ...exchange,
        tool: null,
        outcome: { kind: "done", sources: event.sources },
      };
    case "failed":
      return {
        ...exchange,
        tool: null,
        outcome: { kind: "failed", reason: event.reason },
      };
  }
}

// 答えている往復が `id` のときだけ、替える。止めた後や、会話を消した後に届いたものは捨てる。
function update(
  conversation: Conversation,
  id: number,
  change: (exchange: Exchange) => Exchange,
): Conversation {
  const current = answeringOf(conversation);
  if (current?.id !== id) return conversation;
  return conversation.with(-1, change(current));
}

/**
 * 会話を、1つの出来事の分だけ進める。
 *
 * 答えている間は、次の質問も、聞き直しも受けない。
 *
 * @param conversation 今の会話。
 * @param action 出来事。
 * @returns 次の会話。変わらなければ、同じもの。
 */
export function reduceConversation(
  conversation: Conversation,
  action: ConversationAction,
): Conversation {
  switch (action.type) {
    case "ask":
      return answeringOf(conversation) === undefined
        ? [...conversation, started(action.id, action.question)]
        : conversation;
    case "retry": {
      const last = retryableOf(conversation);
      return last === undefined
        ? conversation
        : conversation.with(-1, started(action.id, last.question));
    }
    case "event":
      return update(conversation, action.id, (exchange) =>
        received(exchange, action.event),
      );
    case "end":
      return update(conversation, action.id, (exchange) => ({
        ...exchange,
        tool: null,
        outcome: action.outcome,
      }));
    case "clear":
      return [];
  }
}

// `max` 文字(UTF-16 の単位)までに切る。サロゲートの組の途中では切らない。
function cutTo(text: string, max: number): string {
  if (text.length <= max) return text;
  return text.slice(0, max).replace(/[\uD800-\uDBFF]$/, "");
}

function turnOf({ question, answer, outcome }: Exchange): Turn {
  const mark = outcome.kind === "done" ? "" : UNFINISHED_ANSWER_MARK;
  return {
    question: cutTo(question, ASSISTANT_TURN_TEXT_MAX_LENGTH),
    answer: cutTo(answer, ASSISTANT_TURN_TEXT_MAX_LENGTH - mark.length) + mark,
  };
}

/**
 * 次の質問に添えて送る、今までの会話を作る。
 *
 * 答えの文字が1つもない往復(断られた、すぐ止めた、など)は、送らない。
 * 途中で終わった答えは、そのことを添えて送る。長い文は切る。サーバーは、超えると質問ごと断るため。
 *
 * @param conversation 次の質問を足す前の会話。
 * @returns 古い順。直近の `ASSISTANT_TURNS_MAX` 往復まで。
 */
export function historyOf(conversation: Conversation): Turn[] {
  return conversation
    .filter((exchange) => exchange.answer !== "")
    .slice(-ASSISTANT_TURNS_MAX)
    .map(turnOf);
}
