import type { Clock } from "@/server/application/ports/clock";
import type { PhoneStore } from "@/server/application/ports/phone-store";
import { PHONE_USED_INTERVAL_MS } from "@/server/domain/phone";

/**
 * 鍵から、登録したスマホを見分ける。
 *
 * @param key 要求が持ってきた鍵。
 * @returns スマホの ID。登録していなければ null。
 */
export type PhoneAccess = (key: string) => string | null;

type Dependencies = {
  readonly clock: Clock;
  /** 鍵を、保存する形にする。 */
  readonly hash: (token: string) => string;
  readonly phones: Pick<PhoneStore, "findIdByKeyHash" | "markUsed">;
};

/**
 * スマホの鍵の確かめを作る。
 *
 * 保存先は毎回引き、覚えない。登録を消したら、次の要求からすぐ断るためである。
 * ハッシュで引くので、比べる時間から鍵は分からない。
 */
export function createPhoneAccess({
  clock,
  hash,
  phones,
}: Dependencies): PhoneAccess {
  const writtenAt = new Map<string, number>();
  return (key) => {
    const id = phones.findIdByKeyHash(hash(key));
    if (id === null) return null;
    const now = clock.now();
    const last = writtenAt.get(id);
    if (last === undefined || now.getTime() - last >= PHONE_USED_INTERVAL_MS) {
      writtenAt.set(id, now.getTime());
      phones.markUsed(id, now);
    }
    return id;
  };
}
