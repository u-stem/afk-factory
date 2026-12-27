import {
  createHash,
  randomBytes,
  randomInt,
  timingSafeEqual,
} from "node:crypto";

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

/**
 * 推測できない値を、保存する形にする。
 *
 * 値は32バイトの乱数なので、総当たりを遅くする仕組みは要らない。人が決めた言葉には使わない。
 *
 * @param token `randomToken` が作った値。
 * @returns SHA-256 を base64url にした43文字。
 */
export function hashToken(token: string): string {
  return digest(token).toString("base64url");
}

/**
 * 人が見比べる番号を、無作為に選ぶ。
 *
 * @param digits 桁数。
 * @returns 先頭の 0 も残した、数字の並び。
 */
export function randomDigits(digits: number): string {
  return String(randomInt(10 ** digits)).padStart(digits, "0");
}
