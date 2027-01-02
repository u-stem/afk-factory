import { z } from "zod";

import { readAnswerStream } from "@/client/features/assistant/api/answer-stream";
import type { Ask, AskEnd } from "@/client/features/assistant/lib/session";
import { createApiClient } from "@/client/lib/api-client";
import type { AppType } from "@/server/presentation/api";

const questions = createApiClient<AppType>().api.assistant.questions;

const refusalSchema = z.union([
  z.object({
    reason: z.enum([
      "not_logged_in",
      "codex_not_logged_in",
      "held",
      "assistant_busy",
    ]),
  }),
  z.object({ reason: z.literal("usage_limited"), untilMs: z.number() }),
]);

const SERVER_FAILURE = { kind: "unsent", reason: "server" } as const;

async function refusedBy(response: {
  readonly json: () => Promise<unknown>;
}): Promise<AskEnd> {
  const parsed = refusalSchema.safeParse(
    await response.json().catch(() => undefined),
  );
  return parsed.success
    ? { kind: "refused", refusal: parsed.data }
    : SERVER_FAILURE;
}

/**
 * アシスタントに質問を送り、答えを届いた順に伝える。失敗しても例外は投げず、終わり方を返す。
 *
 * `signal` が出たら、通信を切る。サーバーは、切れたことを知って、エージェントを止める。
 *
 * @param body 質問、見ている画面、今までの会話。
 * @param options.signal 止める合図。
 * @param options.onEvent 答えの出来事を受ける関数。
 * @returns 終わり方。断られた(409)、受け付けられなかった(400)、通信の失敗、それ以外の失敗を分ける。
 */
export const askAssistant: Ask = async (body, { signal, onEvent }) => {
  const response = await questions
    .$post({ json: { ...body, turns: [...body.turns] } }, { init: { signal } })
    .catch(() => undefined);
  if (response === undefined) return { kind: "unsent", reason: "network" };
  // RPC の型にない状態(500 など)も届きうるので、数値として比べる。
  const status: number = response.status;
  if (status === 409) return refusedBy(response);
  if (status === 400) return { kind: "unsent", reason: "invalid" };
  if (status !== 200 || response.body === null) return SERVER_FAILURE;
  return { kind: await readAnswerStream(response.body, onEvent) };
};
