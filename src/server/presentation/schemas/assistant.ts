import { z } from "zod";

import {
  ASSISTANT_QUESTION_MAX_LENGTH,
  ASSISTANT_TURN_TEXT_MAX_LENGTH,
  ASSISTANT_TURNS_MAX,
  ASSISTANT_VIEW_PATH_MAX_LENGTH,
} from "@/server/presentation/request-limits";

const turnText = z.string().max(ASSISTANT_TURN_TEXT_MAX_LENGTH);

/** アシスタントへの質問の本文。 */
export const assistantQuestionBody = z.object({
  conversation: z.uuid(),
  // 空白だけの質問は受けない。
  question: z.string().max(ASSISTANT_QUESTION_MAX_LENGTH).regex(/\S/),
  view: z.object({ path: z.string().max(ASSISTANT_VIEW_PATH_MAX_LENGTH) }),
  // 古い順。
  turns: z
    .array(z.object({ question: turnText, answer: turnText }))
    .max(ASSISTANT_TURNS_MAX),
});
