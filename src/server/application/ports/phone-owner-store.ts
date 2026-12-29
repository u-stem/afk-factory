import type { PhoneTunnelOwner } from "@/server/application/ports/phone-tunnel";

/** デバイスの入口の持ち主の保存先。1件だけ持つ。 */
export interface PhoneOwnerStore {
  /**
   * 持ち主。
   *
   * @returns 登録を始めたことがなければ null。
   */
  get(): PhoneTunnelOwner | null;
  /** 持ち主を書き換える。 */
  set(owner: PhoneTunnelOwner): void;
}
