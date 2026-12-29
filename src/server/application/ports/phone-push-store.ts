import type { PhonePushTarget } from "@/server/application/ports/phone-push-sender";

/** 通知を入れたデバイス1台の、送り先と、知らせ済みの印。 */
export type PhonePushSubscription = PhonePushTarget & {
  readonly phoneId: string;
  /** 知らせ済みにした人の出番の `key`。古い順。 */
  readonly told: readonly string[];
};

/** 通知を入れたデバイスの保存先。デバイス1台に1つだけ持つ。登録を外すと、一緒に消える。 */
export interface PhonePushStore {
  /** 通知を入れていなければ null。 */
  find(phoneId: string): PhonePushSubscription | null;
  list(): readonly PhonePushSubscription[];
  /** 書く。前のものがあれば置き換える。 */
  save(subscription: PhonePushSubscription): void;
  /** 知らせ済みの印を書く。送り先が `endpoint` から変わっていれば、何もしない。 */
  setTold(phoneId: string, endpoint: string, told: readonly string[]): void;
  /**
   * 消す。
   *
   * @param endpoint 渡すと、送り先がこれのときだけ消す。
   */
  remove(phoneId: string, endpoint?: string): void;
}
