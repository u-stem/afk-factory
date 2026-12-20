import { and, desc, gte, lt } from "drizzle-orm";
import { z } from "zod";

import type { SettingChangeRepository } from "@/server/application/ports/setting-change-repository";
import {
  isSettingChangeEntry,
  isSettingChangeScope,
  type SettingChange,
  settingChangeActor,
  type SettingChangeRecord,
  type SettingValue,
} from "@/server/domain/setting-change";
import type { AppDatabase } from "@/server/infrastructure/db/open-database";
import { settingChanges } from "@/server/infrastructure/db/schema";

// 値は、真偽、数、文字、文字だけの組のどれかである。
const valueSchema = z.union([
  z.boolean(),
  z.number(),
  z.string(),
  z.record(z.string(), z.string()),
]);

/** 履歴に足す1行。変えた者(`actor`)は、入口から決めるので持たない。 */
export type NewSettingChange = Omit<SettingChange, "id" | "actor">;

/**
 * 設定の履歴に、1行足す。
 *
 * 設定を書いたのと同じトランザクションの中で呼ぶ。履歴は、追記だけで、書き換えも消しもしない。
 *
 * @param executor 接続か、トランザクション。
 * @param change 足す行。値は JSON の文字列にして書く。なかった値は、NULL にする。
 * @returns 足した行の ID。離席が、自動進行を入れた行を、後で見つけるために使う。
 */
export function recordSettingChange(
  executor: Pick<AppDatabase, "insert">,
  change: NewSettingChange,
): number {
  return executor
    .insert(settingChanges)
    .values({
      scope: change.scope,
      targetId: change.targetId,
      targetLabel: change.targetLabel,
      key: change.key,
      before: change.before === null ? null : JSON.stringify(change.before),
      after: change.after === null ? null : JSON.stringify(change.after),
      changedAt: change.changedAt,
      actor: settingChangeActor(change.entry),
      entry: change.entry,
    })
    .returning({ id: settingChanges.id })
    .get().id;
}

type ReadValue =
  | { readonly ok: true; readonly value: SettingValue | null }
  | { readonly ok: false };

// 値の列を読み戻す。NULL は、値がないことである。JSON でない値と、決めた形でない値は、読めない値にする。
function readValue(text: string | null): ReadValue {
  if (text === null) return { ok: true, value: null };
  try {
    const parsed = valueSchema.safeParse(JSON.parse(text));
    if (parsed.success) return { ok: true, value: parsed.data };
  } catch {
    // JSON でない値は、決めた形でない値と同じに、読めない値にする。
  }
  return { ok: false };
}

// 1行を読み戻す。読めない列があれば、行の ID と列の名前だけの行にする。
function decode(row: typeof settingChanges.$inferSelect): SettingChangeRecord {
  if (!isSettingChangeScope(row.scope)) {
    return { id: row.id, unreadable: "scope" };
  }
  if (!isSettingChangeEntry(row.entry)) {
    return { id: row.id, unreadable: "entry" };
  }
  // 変えた者は、入口から決まる。食い違う行は、書き方が壊れている。
  const actor = settingChangeActor(row.entry);
  if (row.actor !== actor) return { id: row.id, unreadable: "actor" };
  const before = readValue(row.before);
  if (!before.ok) return { id: row.id, unreadable: "before" };
  const after = readValue(row.after);
  if (!after.ok) return { id: row.id, unreadable: "after" };
  return {
    id: row.id,
    scope: row.scope,
    targetId: row.targetId,
    targetLabel: row.targetLabel,
    key: row.key,
    before: before.value,
    after: after.value,
    changedAt: row.changedAt,
    actor,
    entry: row.entry,
  };
}

/**
 * SQLite に保存した設定の履歴を読む `SettingChangeRepository` を作る。
 *
 * @param db `openDatabase` で開いた接続。
 * @returns 設定の履歴の読み出し。
 */
export function createSqliteSettingChangeRepository(
  db: AppDatabase,
): SettingChangeRepository {
  return {
    list({ since, until, limit }) {
      return db
        .select()
        .from(settingChanges)
        .where(
          and(
            since === null ? undefined : gte(settingChanges.changedAt, since),
            until === null ? undefined : lt(settingChanges.changedAt, until),
          ),
        )
        .orderBy(desc(settingChanges.changedAt), desc(settingChanges.id))
        .limit(limit)
        .all()
        .map(decode);
    },
  };
}
