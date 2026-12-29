import type { PhoneOwnerStore } from "@/server/application/ports/phone-owner-store";
import type { AppDatabase } from "@/server/infrastructure/db/open-database";
import { phoneOwner } from "@/server/infrastructure/db/schema";

const ONLY_ID = 1;

/**
 * SQLite に保存する `PhoneOwnerStore` を作る。
 *
 * @param db `openDatabase` で開いた接続。
 * @returns デバイスの入口の持ち主の保存先。
 */
export function createSqlitePhoneOwnerStore(db: AppDatabase): PhoneOwnerStore {
  return {
    get: () =>
      db
        .select({ host: phoneOwner.host, login: phoneOwner.login })
        .from(phoneOwner)
        .get() ?? null,
    set({ host, login }) {
      db.insert(phoneOwner)
        .values({ id: ONLY_ID, host, login })
        .onConflictDoUpdate({ target: phoneOwner.id, set: { host, login } })
        .run();
    },
  };
}
