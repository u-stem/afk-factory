/**
 * デバイスへの通知の本文の暗号(RFC 8291 と RFC 8188 の `aes128gcm`)。
 *
 * 通知は Apple の配信を通る。暗号にした本文を読めるのは、通知を入れたデバイスだけである。
 */

import { createCipheriv, createECDH, hkdfSync, randomBytes } from "node:crypto";

import type { PhonePushTarget } from "@/server/application/ports/phone-push-sender";

const CURVE = "prime256v1";
const SALT_BYTES = 16;
// 1つにまとめた本文の大きさ(バイト)。中身は1つだけなので、上限をそのまま書く。
const RECORD_BYTES = 4096;
// 続きのない、最後の中身である印。
const LAST_RECORD = 2;

const derive = (
  key: Buffer,
  salt: Buffer,
  info: string | Buffer,
  length: number,
) => Buffer.from(hkdfSync("sha256", key, salt, info, length));

/** 1通ごとに変える値。規格の例と比べるテストだけが渡す。 */
type PushRandom = {
  /** 1通だけに使う、送る側の秘密鍵。 */
  readonly senderKey: Buffer;
  readonly salt: Buffer;
};

/**
 * 通知の本文を暗号にする。
 *
 * @param text 本文。
 * @param target 送り先の公開鍵と、共有の値。
 * @param random 1通ごとに変える値。省くと、毎回新しく作る。
 * @returns 送る本文。塩、送る側の公開鍵、暗号の順に並ぶ。
 * @throws {Error} 送り先の公開鍵が、曲線の上にないとき。
 */
export function encryptPush(
  text: string,
  target: Pick<PhonePushTarget, "p256dh" | "auth">,
  random?: PushRandom,
): Buffer {
  const salt = random?.salt ?? randomBytes(SALT_BYTES);
  const sender = createECDH(CURVE);
  if (random === undefined) sender.generateKeys();
  else sender.setPrivateKey(random.senderKey);
  const senderPublic = sender.getPublicKey();
  const receiverPublic = Buffer.from(target.p256dh, "base64url");

  const shared = derive(
    sender.computeSecret(receiverPublic),
    Buffer.from(target.auth, "base64url"),
    Buffer.concat([
      Buffer.from("WebPush: info\0"),
      receiverPublic,
      senderPublic,
    ]),
    32,
  );
  const cipher = createCipheriv(
    "aes-128-gcm",
    derive(shared, salt, "Content-Encoding: aes128gcm\0", 16),
    derive(shared, salt, "Content-Encoding: nonce\0", 12),
  );
  const recordSize = Buffer.alloc(4);
  recordSize.writeUInt32BE(RECORD_BYTES);
  return Buffer.concat([
    salt,
    recordSize,
    Buffer.from([senderPublic.length]),
    senderPublic,
    cipher.update(text, "utf8"),
    cipher.update(Buffer.from([LAST_RECORD])),
    cipher.final(),
    cipher.getAuthTag(),
  ]);
}
