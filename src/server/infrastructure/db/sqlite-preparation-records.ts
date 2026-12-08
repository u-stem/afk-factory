import { and, asc, desc, eq, isNull, sql } from "drizzle-orm";
import { z } from "zod";

import type { PreparationRecords } from "@/server/application/ports/preparation-records";
import type { RepositoryOwner } from "@/server/domain/repository-identity";
import {
  compareByAge,
  DRAFT_FAILURE_KINDS,
  type Preparation,
  PREPARATION_STATES,
  PREPARATION_TRIGGERS,
} from "@/server/domain/repository-preparation";
import type { AppDatabase } from "@/server/infrastructure/db/open-database";
import {
  approvalSchema,
  draftSchema,
  noticeSchema,
  verificationSchema,
} from "@/server/infrastructure/db/preparation-json";
import { repositoryPreparations } from "@/server/infrastructure/db/schema";

const stateSchema = z.enum(PREPARATION_STATES);
const triggerSchema = z.enum(PREPARATION_TRIGGERS);
const failureKindSchema = z.enum(DRAFT_FAILURE_KINDS).nullable();

type Row = typeof repositoryPreparations.$inferSelect;

// 1つの列を読む。合わなければ、行と列を名指しして止める。API は 500 を返す。
function field<T>(
  schema: z.ZodType<T>,
  value: unknown,
  row: Row,
  column: string,
): T {
  const parsed = schema.safeParse(value);
  if (!parsed.success) {
    throw new Error(`Invalid preparation row ${row.id}: ${column}`);
  }
  return parsed.data;
}

// JSON の列を読む。JSON でなければ、形が違う値として扱い、確かめで落とす。
function jsonField<T>(
  schema: z.ZodType<T>,
  text: string | null,
  row: Row,
  column: string,
): T | null {
  if (text === null) return null;
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    json = undefined;
  }
  return field(schema, json, row, column);
}

function toPreparation(row: Row): Preparation {
  return {
    id: row.id,
    githubId: row.githubId,
    fullName: row.fullName,
    trigger: field(triggerSchema, row.trigger, row, "trigger"),
    state: field(stateSchema, row.state, row, "state"),
    version: row.version,
    draft: jsonField(draftSchema, row.draft, row, "draft"),
    baseSha: row.baseSha,
    sessionId: row.sessionId,
    costUsd: row.costUsd,
    activeMs: row.activeMs,
    failureKind: field(failureKindSchema, row.failureKind, row, "failure_kind"),
    failureDetail: row.failureDetail,
    approval: jsonField(approvalSchema, row.approval, row, "approval"),
    approvalClaudeMd: row.approvalClaudeMd,
    verifiedSha: row.verifiedSha,
    commitSha: row.commitSha,
    verification: jsonField(
      verificationSchema,
      row.verification,
      row,
      "verification",
    ),
    notice: jsonField(noticeSchema, row.notice, row, "notice"),
    branch: row.branch,
    prNumber: row.prNumber,
    prUrl: row.prUrl,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    finishedAt: row.finishedAt,
  };
}

function encode(value: object | null): string | null {
  return value === null ? null : JSON.stringify(value);
}

// 更新で JSON の列を書く。書いていない(undefined)列は、変えない。
function encodeChange(
  column: string,
  value: object | null | undefined,
): Record<string, string | null> {
  return value === undefined ? {} : { [column]: encode(value) };
}

// 新しい順に並べて、先頭の1行だけを読む。`created_at` と `id` の索引の並びと同じにする。
const NEWEST_FIRST = [
  desc(repositoryPreparations.createdAt),
  desc(repositoryPreparations.id),
] as const;

// リポジトリの最新の試みの行を選ぶ。選ぶ決まりは、domain の `isSameRepository` と同じにする。
// 両方が GitHub の ID を持てば ID で、どちらかが持たなければ、大文字と小文字を区別せずに名前で見分ける。
// ID を持つ行は索引だけで1行を引く。ID を持たない行は、名前の一致を絞るため、その行をすべて調べる(古い行だけなので少ない)。
// 名前の比べは、SQLite の `lower()` が ASCII だけを小文字にするので、ASCII の名前を前提にする。GitHub のリポジトリ名は ASCII である。
function newestRow(db: AppDatabase, { githubId, fullName }: RepositoryOwner) {
  const sameName = sql`lower(${repositoryPreparations.fullName}) = lower(${fullName})`;
  const byId =
    githubId === null
      ? undefined
      : db
          .select()
          .from(repositoryPreparations)
          .where(eq(repositoryPreparations.githubId, githubId))
          .orderBy(...NEWEST_FIRST)
          .limit(1)
          .get();
  const byName = db
    .select()
    .from(repositoryPreparations)
    .where(
      githubId === null
        ? sameName
        : and(isNull(repositoryPreparations.githubId), sameName),
    )
    .orderBy(...NEWEST_FIRST)
    .limit(1)
    .get();
  if (byId === undefined) return byName;
  if (byName === undefined) return byId;
  return compareByAge(byId, byName) >= 0 ? byId : byName;
}

/**
 * SQLite に保存する `PreparationRecords` を作る。
 *
 * @param db `openDatabase` で開いた接続。
 * @returns リポジトリの準備の試みの保存先。
 */
export function createSqlitePreparationRecords(
  db: AppDatabase,
): PreparationRecords {
  return {
    list: () =>
      db
        .select()
        .from(repositoryPreparations)
        .orderBy(
          asc(repositoryPreparations.createdAt),
          asc(repositoryPreparations.id),
        )
        .all()
        .map(toPreparation),

    latest(repository) {
      const row = newestRow(db, repository);
      return row === undefined ? undefined : toPreparation(row);
    },

    add(preparation) {
      db.insert(repositoryPreparations)
        .values({
          ...preparation,
          draft: encode(preparation.draft),
          approval: encode(preparation.approval),
          verification: encode(preparation.verification),
          notice: encode(preparation.notice),
        })
        .run();
    },

    update(id, from, { draft, approval, verification, notice, ...change }) {
      return (
        db
          .update(repositoryPreparations)
          .set({
            ...change,
            ...encodeChange("draft", draft),
            ...encodeChange("approval", approval),
            ...encodeChange("verification", verification),
            ...encodeChange("notice", notice),
          })
          .where(
            and(
              eq(repositoryPreparations.id, id),
              eq(repositoryPreparations.state, from),
            ),
          )
          .returning({ id: repositoryPreparations.id })
          .all().length > 0
      );
    },
  };
}
