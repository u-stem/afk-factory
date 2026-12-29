/**
 * デバイスに通知を送る、この Mac の名乗り(RFC 8292 の VAPID)。
 *
 * デバイスは、通知を入れたときに渡された公開鍵の持ち主からの通知だけを受ける。鍵が替わると、入れ直すまで届かない。
 */

import { createECDH, createPrivateKey, sign } from "node:crypto";
import { join } from "node:path";

// 名乗りが使える長さ(秒)。Apple は、1日より長いものを断る。
const LIFETIME_SECONDS = 12 * 60 * 60;
// 作り直すまでの長さ(ミリ秒)。Apple は、1時間に1回より多く作り直さないよう求めている。
const RENEW_MS = 6 * 60 * 60 * 1000;
// 連絡先。規格は URL かメールの住所を求める。利用者を表すものは送らず、例のための名前を書く。
const CONTACT = "https://example.com";

/** この Mac の名乗り。 */
export type PushIdentity = {
  /** 公開鍵(base64url)。 */
  readonly publicKey: string;
  /**
   * 送る要求の `Authorization` の値。
   *
   * @param endpoint 送り先の URL。
   */
  authorization(endpoint: string): string;
};

/**
 * 鍵のファイルの場所。中身の形と権限は、アクセスキーと同じである(`ensureAccessKey`)。
 *
 * @param dataHome `resolveDataHome` が決めた置き場の絶対パス。
 * @param port サーバーが待ち受けるポート。
 */
export function pushKeyPath(dataHome: string, port: number): string {
  return join(dataHome, "phone", `push-${port}`);
}

const encode = (value: object) =>
  Buffer.from(JSON.stringify(value)).toString("base64url");

/**
 * 秘密鍵から、名乗りを作る。
 *
 * @param privateKey 32バイトの乱数(base64url)。P-256 の秘密鍵として使う。
 * @param now 今の時刻(ミリ秒)を返す関数。
 * @returns 公開鍵と、送る要求に付ける値を作る関数。
 */
export function createPushIdentity(
  privateKey: string,
  now: () => number,
): PushIdentity {
  const pair = createECDH("prime256v1");
  pair.setPrivateKey(Buffer.from(privateKey, "base64url"));
  const point = pair.getPublicKey();
  const publicKey = point.toString("base64url");
  const key = createPrivateKey({
    format: "jwk",
    key: {
      kty: "EC",
      crv: "P-256",
      d: privateKey,
      x: point.subarray(1, 33).toString("base64url"),
      y: point.subarray(33).toString("base64url"),
    },
  });
  const made = new Map<string, { at: number; value: string }>();

  return {
    publicKey,
    authorization(endpoint) {
      const { origin } = new URL(endpoint);
      const at = now();
      const last = made.get(origin);
      // 時計が戻ったときも作り直す。先の時刻で作ったものは、終わりが1日より先になり、断られる。
      if (last !== undefined && Math.abs(at - last.at) < RENEW_MS) {
        return last.value;
      }
      const unsigned = `${encode({ typ: "JWT", alg: "ES256" })}.${encode({
        aud: origin,
        exp: Math.floor(at / 1000) + LIFETIME_SECONDS,
        sub: CONTACT,
      })}`;
      const signature = sign("sha256", Buffer.from(unsigned), {
        key,
        dsaEncoding: "ieee-p1363",
      }).toString("base64url");
      const value = `vapid t=${unsigned}.${signature}, k=${publicKey}`;
      made.set(origin, { at, value });
      return value;
    },
  };
}
