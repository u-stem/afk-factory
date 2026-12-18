import { z } from "zod";

import type {
  PrTextFormat,
  SetupPrTextFormat,
} from "@/server/application/ports/pr-text";
import { PR_BODY_LIMIT } from "@/server/domain/pr-body";
import {
  parseJsonAnswer,
  parsePrTextAnswer,
} from "@/server/domain/pr-text-answer";
import { SETUP_PR_LIMITS } from "@/server/domain/setup-pr";
import { toAgentJsonSchema } from "@/server/infrastructure/agent-json-schema";

// エージェントに頼む題と本文の形。`--json-schema` は、この形から作る。
const prTextAsked = z.object({
  title: z.string(),
  body: z.string(),
});

// エージェントの出力を読む形。形は JSON Schema に頼らず、ここで確かめる。
// 題は、頼む形(`prTextAsked`)より意図して厳しい。空の題では PR を作れない。
const prTextSchema = prTextAsked.extend({
  title: z.string().trim().min(1),
});

/**
 * PR の題と本文の形。`--json-schema` に渡す文字列と、結果の読み方を組にする。
 */
export const PR_TEXT_FORMAT: PrTextFormat = {
  jsonSchema: toAgentJsonSchema(prTextAsked),
  parse: parsePrTextValue,
  parseText: (text) => parsePrTextValue(parsePrTextAnswer(text)),
};

function parsePrTextValue(value: unknown) {
  const parsed = prTextSchema.safeParse(value);
  return parsed.success ? parsed.data : undefined;
}

// 初期設定の項目の PR の文の、頼む形。`--json-schema` は、この形から作る。
// 長さの上限(`SETUP_PR_LIMITS`と、本文の`PR_BODY_LIMIT`)は、頼む形に書く。上限を超えた答えは、決まった形でないものとして扱う。PR の本文が、GitHub の上限を超えないようにするため。
const setupPrTextAsked = z.object({
  title: z.string().max(SETUP_PR_LIMITS.title),
  body: z.string().max(PR_BODY_LIMIT),
  reviewPoints: z
    .array(z.string().max(SETUP_PR_LIMITS.point))
    .max(SETUP_PR_LIMITS.reviewPoints),
  excluded: z
    .array(
      z.object({
        run: z.string().max(SETUP_PR_LIMITS.run),
        reason: z.string().max(SETUP_PR_LIMITS.reason),
      }),
    )
    .max(SETUP_PR_LIMITS.excluded),
});

// 読む形。題は、頼む形より意図して厳しい。空の題では PR を作れない。上限は、前後の空白を除いた後の長さで照らす。
const setupPrTextSchema = setupPrTextAsked.extend({
  title: z.string().trim().min(1).pipe(setupPrTextAsked.shape.title),
});

/**
 * 初期設定の項目の PR の文の形。題と本文に、判断が要る点と、入れなかったコマンドを足す。
 */
export const SETUP_PR_TEXT_FORMAT: SetupPrTextFormat = {
  jsonSchema: toAgentJsonSchema(setupPrTextAsked),
  parse: parseSetupPrTextValue,
  parseText: (text) => parseSetupPrTextValue(parseJsonAnswer(text)),
};

function parseSetupPrTextValue(value: unknown) {
  const parsed = setupPrTextSchema.safeParse(value);
  return parsed.success ? parsed.data : undefined;
}
