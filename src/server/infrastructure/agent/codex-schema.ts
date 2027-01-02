import { z } from "zod";

const objectSchema = z.record(z.string(), z.unknown());

// 省ける項目は、値がないことを null で書かせる。
function orNull(schema: unknown): unknown {
  return { anyOf: [schema, { type: "null" }] };
}

// 中にほかの形を持つ項目だけをたどる。`properties` の中は、項目の名前なので、決まった語とみなさない。
function strict(schema: unknown): unknown {
  const parsed = objectSchema.safeParse(schema);
  if (!parsed.success) return schema;
  const { properties, items, anyOf, oneOf, required, ...rest } = parsed.data;
  // 厳格な形は `oneOf` を断る。zod は、種類の欄で分ける和をこの語で書くが、種類が違えば当たるのは1つなので、`anyOf` でも意味は変わらない。
  const choices = anyOf ?? oneOf;
  const fields = objectSchema.safeParse(properties);
  const needed = z.array(z.string()).catch([]).parse(required);
  return {
    ...rest,
    ...(items === undefined ? {} : { items: strict(items) }),
    ...(Array.isArray(choices) ? { anyOf: choices.map(strict) } : {}),
    ...(fields.success
      ? {
          properties: Object.fromEntries(
            Object.entries(fields.data).map(([name, field]) => [
              name,
              needed.includes(name) ? strict(field) : orNull(strict(field)),
            ]),
          ),
          required: Object.keys(fields.data),
          additionalProperties: false,
        }
      : {}),
  };
}

/**
 * 答えの形を、OpenAI の厳格な形に直す。
 *
 * 厳格な形は、項目をすべて必須にし、ほかの項目を断る。ほかの形を渡すと、API が誤りを返す。
 * 決まりは https://developers.openai.com/api/docs/guides/structured-outputs にある(2027-01-02 に確かめた)。
 * どれか1つに当たる形(`oneOf`)も受けないので、`anyOf` に替える。
 * 省ける項目は、null を書ける必須の項目に替える。読む側は、null を、省いたのと同じに読むこと。
 *
 * @param jsonSchema `toAgentJsonSchema` が作った JSON Schema の文字列。
 * @returns 直した JSON Schema の文字列。
 */
export function strictJsonSchema(jsonSchema: string): string {
  return JSON.stringify(strict(JSON.parse(jsonSchema)));
}
