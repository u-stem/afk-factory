import { z } from "zod";

import type { UnseenScreensFormat } from "@/server/application/ports/unseen-screens";
import {
  SCREEN_LOOK_LIMITS,
  SCREEN_LOOK_STATES,
} from "@/server/domain/screen-look";
import { toSingleLine } from "@/server/domain/untrusted-text";
import { toAgentJsonSchema } from "@/server/infrastructure/agent-json-schema";

// 頼む形。`--json-schema` は、この形から作る。
const screenAsked = z.object({
  screen: z.string(),
  state: z.enum(SCREEN_LOOK_STATES),
  reason: z.string(),
});
const screensAsked = z.object({ screens: z.array(screenAsked) });

// 読む形。長い文と多すぎる並びは、断らずに切る。断ると、残った画面があるのに、見させずに進むため。
const shortText = z
  .string()
  .transform((text) =>
    toSingleLine(text.trim(), SCREEN_LOOK_LIMITS.textLength),
  );
const screensSchema = screensAsked.extend({
  screens: z.array(
    screenAsked.extend({
      screen: shortText.pipe(z.string().min(1)),
      reason: shortText,
    }),
  ),
});

/** 最後のコードで見ていない画面の一覧の形。`--json-schema` に渡す文字列と、結果の読み方を組にする。 */
export const UNSEEN_SCREENS_FORMAT: UnseenScreensFormat = {
  jsonSchema: toAgentJsonSchema(screensAsked),
  parse(value) {
    return screensSchema.safeParse(value).data?.screens;
  },
};
