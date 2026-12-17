import { validator } from "hono/validator";
import type { z } from "zod";

import {
  type InvalidType,
  NOT_FOUND,
  toInvalidTypes,
} from "@/server/presentation/responses/errors";

// 問い合わせの形を見る。形が違えば、違った項目ごとに `invalid_type` を並べて 400 を返す。
export function queryParams<T extends z.ZodType>(schema: T) {
  return validator("query", (value, c) => {
    const parsed = schema.safeParse(value);
    if (!parsed.success) {
      return c.json({ errors: toInvalidTypes(parsed.error) }, 400);
    }
    return parsed.data;
  });
}

// パスの ID の形を、本文より先に見る。UUID の形でなければ、本文も DB も見ずに 404 を返す。
export function pathParams<T extends z.ZodType>(schema: T) {
  return validator("param", (value, c) => {
    const parsed = schema.safeParse(value);
    if (!parsed.success) return c.json(NOT_FOUND, 404);
    return parsed.data;
  });
}

// JSON の本文の形を見る。形が違えば、`toErrors` が作ったエラーを並べて 400 を返す。
// 既定では、違った欄ごとに `invalid_type` を並べる。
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
