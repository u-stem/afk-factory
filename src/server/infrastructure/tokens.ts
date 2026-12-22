import { createHash, randomBytes, timingSafeEqual } from "node:crypto";

const TOKEN_BYTES = 32;

/**
 * 推測できない値を作る。
 *
 * @returns 32バイトの乱数を base64url にした43文字。
 */
export function randomToken(): string {
  return randomBytes(TOKEN_BYTES).toString("base64url");
}

function digest(value: string): Buffer {
  return createHash("sha256").update(value).digest();
}

/**
 * 2つの値が同じかを、かかる時間が値によらない方法で比べる。
 *
 * 長さの違いも時間に出さないよう、ハッシュにしてから比べる。
 *
 * @param given 受け取った値。
 * @param expected 正しい値。
 */
export function sameToken(given: string, expected: string): boolean {
  return timingSafeEqual(digest(given), digest(expected));
}
