import { desc, eq } from "drizzle-orm";

import type { PhoneStore } from "@/server/application/ports/phone-store";
import type { AppDatabase } from "@/server/infrastructure/db/open-database";
import {
  phonePushSubscriptions,
  phones,
} from "@/server/infrastructure/db/schema";

/**
 * SQLite に保存する `PhoneStore` を作る。
 *
 * @param db `openDatabase` で開いた接続。
 * @returns 登録したデバイスの保存先。
 */
export function createSqlitePhoneStore(db: AppDatabase): PhoneStore {
  return {
    add(phone) {
      db.insert(phones).values(phone).run();
    },
    list: () =>
      db
        .select({
          id: phones.id,
          name: phones.name,
          registeredAt: phones.registeredAt,
          lastUsedAt: phones.lastUsedAt,
        })
        .from(phones)
        .orderBy(desc(phones.registeredAt), desc(phones.id))
        .all(),
    findByKeyHash: (keyHash) =>
      db
        .select({ id: phones.id, lastUsedAt: phones.lastUsedAt })
        .from(phones)
        .where(eq(phones.keyHash, keyHash))
        .get() ?? null,
    markUsed(id, at) {
      db.update(phones).set({ lastUsedAt: at }).where(eq(phones.id, id)).run();
    },
    remove: (id) =>
      db.transaction((tx) => {
        // 通知の送り先は、デバイスの行を参照しているので、先に消す。
        tx.delete(phonePushSubscriptions)
          .where(eq(phonePushSubscriptions.phoneId, id))
          .run();
        return (
          tx
            .delete(phones)
            .where(eq(phones.id, id))
            .returning({ id: phones.id })
            .all().length > 0
        );
      }),
  };
}
