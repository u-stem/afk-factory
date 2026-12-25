// 1つの会話を持ち、質問を送って、届いた答えを会話に足していくもの。画面の部品から切り離して、確かめられるようにする。

import {
  type AnswerEvent,
  answeringOf,
  type Conversation,
  type ConversationAction,
  historyOf,
  reduceConversation,
  type Refusal,
  retryableOf,
  type Turn,
  type UnsentReason,
} from "@/client/features/assistant/lib/conversation";
import { ASSISTANT_VIEW_PATH_MAX_LENGTH } from "@/shared/server-limits";

/** サーバーへ送る質問。 */
export type AskBody = {
  /** 会話の ID。止めた直後の質問を、サーバーが、ほかの画面の質問と見分ける。 */
  readonly conversation: string;
  readonly question: string;
  readonly view: { readonly path: string };
  readonly turns: readonly Turn[];
};

/** 質問を送った結果。`finished` は `done` か `failed` が届いた、`cut` は届かずに流れが終わった。 */
export type AskEnd =
  | { readonly kind: "finished" }
  | { readonly kind: "cut" }
  | { readonly kind: "refused"; readonly refusal: Refusal }
  | { readonly kind: "unsent"; readonly reason: UnsentReason };

/** 質問を送り、届いた出来事を `onEvent` で伝える関数。`signal` が出たら、通信を切る。 */
export type Ask = (
  body: AskBody,
  options: {
    readonly signal: AbortSignal;
    readonly onEvent: (event: AnswerEvent) => void;
  },
) => Promise<AskEnd>;

/** 会話と、その操作。どれも `this` を使わないので、取り出して渡してよい。 */
export type AssistantSession = {
  readonly subscribe: (listener: () => void) => () => void;
  /** 今の会話。 */
  readonly get: () => Conversation;
  /**
   * 質問する。答えている間と、空白だけの質問は、何もしない。
   *
   * @param question 質問の文。前後の空白は除いて送る。
   * @param path 見ている画面のパス。
   */
  readonly ask: (question: string, path: string) => void;
  /**
   * 途中で終わった最後の質問を、もう一度聞く。
   *
   * @param path 見ている画面のパス。
   */
  readonly retry: (path: string) => void;
  /** 答えの途中で止める。届いた所までは残る。 */
  readonly stop: () => void;
  /** 会話を消す。答えている途中なら、止める。 */
  readonly clear: () => void;
};

/**
 * 会話を1つ作る。
 *
 * @param send 質問を送る関数。
 * @param id 会話の ID。UUID にする。
 */
export function createAssistantSession(
  send: Ask,
  id: string,
): AssistantSession {
  let conversation: Conversation = [];
  let lastId = 0;
  let running: AbortController | undefined;
  const listeners = new Set<() => void>();

  function dispatch(action: ConversationAction): void {
    const next = reduceConversation(conversation, action);
    if (next === conversation) return;
    conversation = next;
    for (const listener of listeners) listener();
  }

  async function run(id: number, body: AskBody): Promise<void> {
    const controller = new AbortController();
    running = controller;
    const end = await send(body, {
      signal: controller.signal,
      onEvent: (event) => dispatch({ type: "event", id, event }),
    }).catch((): AskEnd => ({ kind: "unsent", reason: "server" }));
    // 止めた往復は、もう答えていないので、ここで届く終わりは捨てられる。
    if (end.kind === "cut") {
      dispatch({
        type: "end",
        id,
        outcome: { kind: "failed", reason: "cut" },
      });
    } else if (end.kind !== "finished") {
      dispatch({ type: "end", id, outcome: end });
    }
  }

  function start(
    action: ConversationAction & { readonly type: "ask" | "retry" },
    question: string,
    path: string,
    turns: readonly Turn[],
  ): void {
    dispatch(action);
    void run(action.id, {
      conversation: id,
      question,
      view: { path: path.slice(0, ASSISTANT_VIEW_PATH_MAX_LENGTH) },
      turns,
    });
  }

  function abort(): void {
    running?.abort();
    running = undefined;
  }

  return {
    subscribe: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    get: () => conversation,
    ask: (question, path) => {
      const trimmed = question.trim();
      if (trimmed === "" || answeringOf(conversation) !== undefined) return;
      const turns = historyOf(conversation);
      lastId += 1;
      start(
        { type: "ask", id: lastId, question: trimmed },
        trimmed,
        path,
        turns,
      );
    },
    retry: (path) => {
      const last = retryableOf(conversation);
      if (last === undefined) return;
      const turns = historyOf(conversation.slice(0, -1));
      lastId += 1;
      start({ type: "retry", id: lastId }, last.question, path, turns);
    },
    stop: () => {
      const current = answeringOf(conversation);
      if (current === undefined) return;
      dispatch({ type: "end", id: current.id, outcome: { kind: "stopped" } });
      abort();
    },
    clear: () => {
      dispatch({ type: "clear" });
      abort();
    },
  };
}
