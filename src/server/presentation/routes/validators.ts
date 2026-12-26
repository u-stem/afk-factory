import { validator } from "hono/validator";
import type { z } from "zod";

import {
  type InvalidType,
  NOT_FOUND,
  toInvalidTypes,
} from "@/server/presentation/responses/errors";

/**
 * 問い合わせの形を見る validator を作る。
 *
 * 形が違えば、違った項目ごとに `invalid_type` を並べて 400 を返す。
 *
 * @param schema 問い合わせの形。
 * @returns 通ったら、`c.req.valid("query")` で解いた値を読める validator。
 */
export function queryParams<T extends z.ZodType>(schema: T) {
  return validator("query", (value, c) => {
    const parsed = schema.safeParse(value);
    if (!parsed.success) {
      return c.json({ errors: toInvalidTypes(parsed.error) }, 400);
    }
    return parsed.data;
  });
}

/**
 * パスの ID の形を、本文より先に見る validator を作る。
 *
 * UUID の形でなければ、本文も DB も見ずに 404 を返す。
 *
 * @param schema パスの変数の形。
 * @returns 通ったら、`c.req.valid("param")` で解いた値を読める validator。
 */
export function pathParams<T extends z.ZodType>(schema: T) {
  return validator("param", (value, c) => {
    const parsed = schema.safeParse(value);
    if (!parsed.success) return c.json(NOT_FOUND, 404);
    return parsed.data;
  });
}

/**
 * multipart の本文の形を見る validator を作る。
 *
 * 形が違えば、`toErrors` が作ったエラーを並べて 400 を返す。
 *
 * @param schema 本文の形。同じ名前の部分が2つ以上あれば、並びで渡る。
 * @param toErrors 形の違いを 400 の本文の `errors` にする関数。
 * @returns 通ったら、`c.req.valid("form")` で解いた値を読める validator。
 */
export function formBody<T extends z.ZodType>(
  schema: T,
  toErrors: (error: z.ZodError) => InvalidType[],
) {
  return validator("form", (value, c) => {
    const parsed = schema.safeParse(value);
    if (!parsed.success) {
      return c.json({ errors: toErrors(parsed.error) }, 400);
    }
    return parsed.data;
  });
}

/**
 * JSON の本文の形を見る validator を作る。
 *
 * 形が違えば、`toErrors` が作ったエラーを並べて 400 を返す。
 *
 * @param schema 本文の形。
 * @param toErrors 形の違いを 400 の本文の `errors` にする関数。既定は、違った欄ごとに `invalid_type` を並べる。
 * @returns 通ったら、`c.req.valid("json")` で解いた値を読める validator。
 */
export function jsonBody<T extends z.ZodType>(
  schema: T,
  toErrors: (error: z.ZodError) => InvalidType[] = toInvalidTypes,
) {
  return validator("json", (value, c) => {
    const parsed = schema.safeParse(value);
    if (!parsed.success) {
      return c.json({ errors: toErrors(parsed.error) }, 400);
    }
    return parsed.data;
  });
}
