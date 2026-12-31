import { z } from "zod";

import { QUESTION_SIZES as SIZES } from "@/server/domain/asked-question";

/** 人が選んで答える問いの形。エージェントに頼む形と、保存した値を読み戻す形の、どちらにも使う。 */
export const ASKED_QUESTION = z.strictObject({
  text: z.string().max(SIZES.text),
  options: z.array(z.string().max(SIZES.option)).max(SIZES.options),
  recommended: z.int().nullable(),
  reason: z.string().max(SIZES.reason),
});
