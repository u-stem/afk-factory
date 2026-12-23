import type { AssistantRefusal } from "@/server/application/answer-question";
import type { AssistantEvent } from "@/server/domain/assistant";
import { conflict } from "@/server/presentation/responses/errors";

/**
 * 答えの流れの1行。`POST /api/assistant/questions` が、1行に1つの JSON で返す。
 *
 * 流れは Hono RPC の型に載らないので、画面は、ここから型を取る。
 *
 * @public
 */
export type AssistantStreamEvent = AssistantEvent;

/** 答えの流れの `Content-Type`。1行に1つの JSON である。 */
export const ASSISTANT_STREAM_TYPE = "application/x-ndjson; charset=utf-8";

/**
 * 断った理由を、409 の本文にする。
 *
 * @param refusal ユースケースが返した理由。
 * @returns 利用の上限のときだけ、解ける時刻(UTC のミリ秒)を `untilMs` に持つ。
 */
export function toAssistantRefusal(
  refusal: AssistantRefusal,
): ReturnType<typeof conflict> & { readonly untilMs?: number } {
  return {
    ...conflict(refusal.reason),
    ...(refusal.reason === "usage_limited" ? { untilMs: refusal.untilMs } : {}),
  };
}

/** 起きたことを、届いた順に流す本文。 */
type AssistantStream = {
  readonly body: ReadableStream<Uint8Array>;
  /** 1行を流す。閉じた後と、相手が切った後は、何もしない。 */
  emit(event: AssistantStreamEvent): void;
  /** 流れを終える。 */
  close(): void;
  /** 相手が、流れの途中で切ったら出る合図。 */
  readonly signal: AbortSignal;
};

/**
 * 答えの流れの本文を作る。
 *
 * 応答を返す前に起きたことも、流れの中にためておき、返した後に届ける。
 */
export function createAssistantStream(): AssistantStream {
  const encoder = new TextEncoder();
  const left = new AbortController();
  let open = true;
  // `start` は、流れを作るときに同期で呼ばれるので、返した後は必ずある。
  let controller: ReadableStreamDefaultController<Uint8Array> | undefined;
  const body = new ReadableStream<Uint8Array>({
    start(started) {
      controller = started;
    },
    cancel() {
      open = false;
      left.abort();
    },
  });
  return {
    body,
    emit(event) {
      if (!open) return;
      controller?.enqueue(encoder.encode(`${JSON.stringify(event)}\n`));
    },
    close() {
      if (!open) return;
      open = false;
      controller?.close();
    },
    signal: left.signal,
  };
}
