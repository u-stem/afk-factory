import type { Clock } from "@/server/application/ports/clock";
import type { PhoneStore } from "@/server/application/ports/phone-store";
import { PHONE_USED_INTERVAL_MS } from "@/server/domain/phone";

/**
 * 鍵から、登録したデバイスを見分ける。
 *
 * @param key 要求が持ってきた鍵。
 * @returns デバイスの ID。登録していなければ null。
 */
export type PhoneAccess = (key: string) => string | null;

type Dependencies = {
  readonly clock: Clock;
  /** 鍵を、保存する形にする。 */
  readonly hash: (token: string) => string;
  readonly phones: Pick<PhoneStore, "findByKeyHash" | "markUsed">;
};

/**
 * デバイスの鍵の確かめを作る。
 *
 * 保存先は毎回引き、覚えない。登録を消したら、次の要求からすぐ断るためである。
 * ハッシュで引くので、比べる時間から鍵は分からない。
 *
 * @param deps 時計、鍵の形の変え方、保存先。
 * @returns 鍵の確かめ。使った時刻も、間を空けて書く。
 */
export function createPhoneAccess({
  clock,
  hash,
  phones,
}: Dependencies): PhoneAccess {
  return (key) => {
    const phone = phones.findByKeyHash(hash(key));
    if (phone === null) return null;
    const now = clock.now();
    const last = phone.lastUsedAt?.getTime() ?? 0;
    if (now.getTime() - last >= PHONE_USED_INTERVAL_MS) {
      phones.markUsed(phone.id, now);
    }
    return phone.id;
  };
}
