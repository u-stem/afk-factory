import { z } from "zod";

import type {
  PrTextFormat,
  SetupPrTextFormat,
} from "@/server/application/ports/pr-text";
import { PR_BODY_LIMIT } from "@/server/domain/pr-body";
import {
  OMISSION_DECIDERS,
  PR_OMISSION_LIMITS,
  type PrOmission,
} from "@/server/domain/pr-omissions";
import {
  parseJsonAnswer,
  parsePrTextAnswer,
} from "@/server/domain/pr-text-answer";
import { SETUP_PR_LIMITS } from "@/server/domain/setup-pr";
import { toAgentJsonSchema } from "@/server/infrastructure/agent-json-schema";

// 頼まれた範囲で入れなかった部分の形。長さの上限(`PR_OMISSION_LIMITS`)は、頼む形に書く。
const omittedAsked = z
  .array(
    z.object({
      part: z.string().max(PR_OMISSION_LIMITS.part),
      reason: z.string().max(PR_OMISSION_LIMITS.reason),
      decidedBy: z.enum(OMISSION_DECIDERS),
    }),
  )
  .max(PR_OMISSION_LIMITS.omitted);

// エージェントに頼む題と本文の形。`--json-schema` は、この形から作る。
const prTextAsked = z.object({
  title: z.string(),
  body: z.string(),
  omitted: omittedAsked,
});

// エージェントの出力を読む形。形は JSON Schema に頼らず、ここで確かめる。
// 題は、頼む形(`prTextAsked`)より意図して厳しい。空の題では PR を作れない。
// 入れなかった部分は、題と本文と分けて読む(`omittedValue`)。形が合わなくても、題と本文は使う。
const prTextSchema = z.object({
  title: z.string().trim().min(1),
  body: z.string(),
});

/**
 * PR の題と本文の形。`--json-schema` に渡す文字列と、結果の読み方を組にする。
 *
 * 文で答えた結果は、入れなかった部分を、JSON の文で持つ(`parsePrTextAnswer`)。
 */
export const PR_TEXT_FORMAT: PrTextFormat = {
  jsonSchema: toAgentJsonSchema(prTextAsked),
  parse: (value) =>
    parsePrTextValue(
      value,
      typeof value === "object" && value !== null && "omitted" in value
        ? value.omitted
        : undefined,
    ),
  parseText: (text) => {
    const answer = parsePrTextAnswer(text);
    return parsePrTextValue(
      answer,
      answer?.omitted === undefined ? undefined : jsonOf(answer.omitted),
    );
  },
};

function parsePrTextValue(value: unknown, omitted: unknown) {
  const parsed = prTextSchema.safeParse(value);
  if (!parsed.success) return undefined;
  const read = omittedValue(omitted);
  return read === undefined ? parsed.data : { ...parsed.data, omitted: read };
}

// 入れなかった部分を読む。ないか、形が合わないか、上限を超えていれば undefined。
function omittedValue(value: unknown): readonly PrOmission[] | undefined {
  const parsed = omittedAsked.safeParse(value);
  return parsed.success ? parsed.data : undefined;
}

function jsonOf(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

// 初期設定のタスクの PR の文の、頼む形。`--json-schema` は、この形から作る。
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
 * 初期設定のタスクの PR の文の形。題と本文に、人が決める点と、入れなかったコマンドを足す。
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
