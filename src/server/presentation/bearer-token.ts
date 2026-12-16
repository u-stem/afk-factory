/**
 * `Authorization: Bearer <トークン>` から、トークンを取る。
 *
 * トークンの中身は、ここでは見ない。使えるかは、ユースケースが確かめる。
 *
 * @param header `Authorization` ヘッダーの値。ないときは undefined。
 * @returns トークン。形が違えば null。
 */
export function bearerToken(header: string | undefined): string | null {
  return header?.match(/^Bearer\s+(\S+)$/i)?.[1] ?? null;
}
