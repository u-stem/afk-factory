/** デバイスの通知の送り先。デバイスのブラウザが作り、Mac に渡す。 */
export type PhonePushTarget = {
  /** Apple の配信の住所。 */
  readonly endpoint: string;
  /** 本文を暗号にするための、デバイスの公開鍵(base64url)。 */
  readonly p256dh: string;
  /** 本文を暗号にするための、デバイスと Mac だけが知る値(base64url)。 */
  readonly auth: string;
};

/** デバイスに出す通知の中身。 */
export type PhonePushMessage = {
  readonly title: string;
  readonly body: string;
  /** 同じ条件の通知を、重ねずに置き換えるための名前。 */
  readonly tag: string;
  /** 通知を押したときに開く URL。デバイスの入口の名前から始まる、全体の URL である。 */
  readonly url: string;
};

/**
 * 送った結果。
 *
 * `sent` は、Apple が受け取ったことだけを表す。デバイスに出たかは分からない。
 * `gone` は、送り先がもう使えないことを表す。もう一度送っても届かない。
 */
export type PhonePushResult =
  | { readonly kind: "sent" | "gone" }
  | {
      readonly kind: "failed";
      /** ログに書く理由。送り先と本文は含まない。 */
      readonly reason: string;
    };

/** デバイスに通知を送る口。 */
export interface PhonePushSender {
  /** この Mac の公開鍵(base64url)。デバイスは、この鍵の持ち主からの通知だけを受ける。 */
  publicKey(): string;
  /** 1つの通知を送る。Apple に届かなくても、断られても、投げない。 */
  send(
    target: PhonePushTarget,
    message: PhonePushMessage,
  ): Promise<PhonePushResult>;
}
