import { z } from "zod";

/**
 * 答えが、エージェントに渡した JSON Schema の文字列に沿うかを答える。
 *
 * 頼む形に沿う答えを、読む側が読めるかを、形ごとのテストで確かめるために使う。
 *
 * @param jsonSchema `--json-schema` に渡す文字列。
 * @param answer エージェントの答えに見立てた値。
 */
export function satisfiesJsonSchema(
  jsonSchema: string,
  answer: unknown,
): boolean {
  return z.fromJSONSchema(JSON.parse(jsonSchema)).safeParse(answer).success;
}
