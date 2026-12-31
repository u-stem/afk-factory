import { z } from "zod";

import type { PointAnswer } from "@/server/domain/gate-answers";

const answersStored = z.array(
  z.strictObject({ point: z.string(), answer: z.string() }),
);

/**
 * 人の答えを、保存する文字列にする。
 *
 * @param answers 点ごとの答え。省くか空なら、答えがない。
 * @returns 列の値。答えがなければ null。
 */
export function stringifyAnswers(
  answers: readonly PointAnswer[] = [],
): string | null {
  return answers.length === 0 ? null : JSON.stringify(answers);
}

/**
 * 保存した人の答えを読み戻す。
 *
 * @param text 列の値。
 * @returns 点ごとの答え。答えがなければ空。JSON でないか、形が合わなければ undefined。
 */
export function parseStoredAnswers(
  text: string | null,
): readonly PointAnswer[] | undefined {
  try {
    return answersStored.safeParse(JSON.parse(text ?? "[]")).data;
  } catch {
    return undefined;
  }
}
