import { and, asc, eq } from "drizzle-orm";
import { z } from "zod";

import type {
  PhonePushStore,
  PhonePushSubscription,
} from "@/server/application/ports/phone-push-store";
import { parseJsonColumn } from "@/server/infrastructure/db/json-column";
import type { AppDatabase } from "@/server/infrastructure/db/open-database";
import { phonePushSubscriptions } from "@/server/infrastructure/db/schema";

const toldSchema = z.array(z.string());

// 読めない印は、ないものとする。もう一度知らせるだけで済む。
function toSubscription({
  told,
  ...target
}: typeof phonePushSubscriptions.$inferSelect): PhonePushSubscription {
  return {
    ...target,
    told: toldSchema.safeParse(parseJsonColumn(told)).data ?? [],
  };
}

const at = (phoneId: string, endpoint?: string) =>
  and(
    eq(phonePushSubscriptions.phoneId, phoneId),
    endpoint === undefined
      ? undefined
      : eq(phonePushSubscriptions.endpoint, endpoint),
  );

/**
 * SQLite に保存する `PhonePushStore` を作る。
 *
 * @param db `openDatabase` で開いた接続。
 * @returns 通知を入れたデバイスの保存先。
 */
export function createSqlitePhonePushStore(db: AppDatabase): PhonePushStore {
  return {
    find(phoneId) {
      const row = db
        .select()
        .from(phonePushSubscriptions)
        .where(at(phoneId))
        .get();
      return row === undefined ? null : toSubscription(row);
    },
    list: () =>
      db
        .select()
        .from(phonePushSubscriptions)
        .orderBy(asc(phonePushSubscriptions.phoneId))
        .all()
        .map(toSubscription),
    save({ phoneId, told, ...target }) {
      const values = { ...target, told: JSON.stringify(told) };
      db.insert(phonePushSubscriptions)
        .values({ phoneId, ...values })
        .onConflictDoUpdate({
          target: phonePushSubscriptions.phoneId,
          set: values,
        })
        .run();
    },
    setTold(phoneId, endpoint, told) {
      db.update(phonePushSubscriptions)
        .set({ told: JSON.stringify(told) })
        .where(at(phoneId, endpoint))
        .run();
    },
    remove(phoneId, endpoint) {
      db.delete(phonePushSubscriptions).where(at(phoneId, endpoint)).run();
    },
  };
}
