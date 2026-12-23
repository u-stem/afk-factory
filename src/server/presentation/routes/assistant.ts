import { Hono } from "hono";

import type { ApiUseCases } from "@/server/presentation/api-use-cases";
import {
  ASSISTANT_STREAM_TYPE,
  createAssistantStream,
  toAssistantRefusal,
} from "@/server/presentation/responses/assistant";
import { jsonBody } from "@/server/presentation/routes/validators";
import { assistantQuestionBody } from "@/server/presentation/schemas/assistant";

/**
 * AFK アシスタントのルート。画面だけの操作である。
 *
 * 断るときは、エージェントを起こさずに 409 を返す。
 * 始めたら 200 を返し、起きたこと(`AssistantStreamEvent`)を、1行に1つの JSON で流す。最後の行は、`done` か `failed` である。
 * 画面が接続を切ると、エージェントを止める。
 *
 * @param useCases 各ルートが呼ぶユースケース。
 * @param liftIdleTimeout 検査と本文の検証を通った後に呼ぶ。`createApi` の同名の選択である。
 * @returns `/api` を除いた全体のパスでルートを持つ Hono のアプリ。`createApi` が束ねる。
 */
export function assistantRoutes(
  useCases: Pick<ApiUseCases, "answerQuestion">,
  liftIdleTimeout: ((request: Request) => void) | undefined,
) {
  return new Hono().post(
    "/assistant/questions",
    jsonBody(assistantQuestionBody),
    async (c) => {
      // 検査と本文の検証を通った。ここから先は、エージェントを待って長引くので、idleTimeout を外す。
      liftIdleTimeout?.(c.req.raw);
      const stream = createAssistantStream();
      // 応答を返す前に切れたことは要求の合図で、流している間に切れたことは流れの合図で知る。
      const signal = AbortSignal.any([c.req.raw.signal, stream.signal]);
      const result = await useCases.answerQuestion(
        c.req.valid("json"),
        (event) => stream.emit(event),
        signal,
      );
      if (!result.ok) return c.json(toAssistantRefusal(result.refusal), 409);
      void result.done.then(() => stream.close());
      return c.body(stream.body, 200, {
        "Content-Type": ASSISTANT_STREAM_TYPE,
        "Cache-Control": "no-store",
      });
    },
  );
}
