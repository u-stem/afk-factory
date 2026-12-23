import { z } from "zod";

import { ASSISTANT_LIMITS } from "@/server/domain/assistant";

// 見ている画面のパスの長さの上限。画面のパスは、項目の ID を含んでも、これより十分に短い。
const PATH_MAX_LENGTH = 500;

const turnText = z.string().max(ASSISTANT_LIMITS.turnText);

/** AFK アシスタントへの質問の本文。 */
export const assistantQuestionBody = z.object({
  // 空白だけの質問は受けない。
  question: z.string().max(ASSISTANT_LIMITS.question).regex(/\S/),
  view: z.object({ path: z.string().max(PATH_MAX_LENGTH) }),
  // 古い順。
  turns: z
    .array(z.object({ question: turnText, answer: turnText }))
    .max(ASSISTANT_LIMITS.turns),
});
