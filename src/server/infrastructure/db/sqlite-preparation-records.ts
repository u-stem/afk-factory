import { and, asc, eq } from "drizzle-orm";
import { z } from "zod";

import type { PreparationRecords } from "@/server/application/ports/preparation-records";
import type { ConfigDraft } from "@/server/domain/config-draft";
import {
  DRAFT_FAILURE_KINDS,
  type Preparation,
  PREPARATION_STATES,
  PREPARATION_TRIGGERS,
} from "@/server/domain/repository-preparation";
import type { AppDatabase } from "@/server/infrastructure/db/open-database";
import { repositoryPreparations } from "@/server/infrastructure/db/schema";

// 仕上げた案の形。DB には JSON の文字列で持つので、読み戻すときに確かめる。型は domain の `ConfigDraft` に結ぶ。
const sourceSchema = z
  .object({ path: z.string(), key: z.string().nullable() })
  .nullable();
const commandSchema = z.object({
  run: z.string(),
  source: sourceSchema,
  reason: z.string(),
});
const draftSchema: z.ZodType<ConfigDraft> = z.object({
  setup: z.array(commandSchema),
  checks: z.array(commandSchema.extend({ name: z.string() })),
  prTemplate: z.string().nullable(),
  protectedPaths: z.array(z.string()),
  excluded: z.array(
    z.object({
      by: z.enum(["agent", "factory"]),
      run: z.string(),
      reason: z.string(),
    }),
  ),
  removedChecks: z.array(z.string()),
});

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

function draftOf(row: Row): ConfigDraft | null {
  if (row.draft === null) return null;
  let json: unknown;
  try {
    json = JSON.parse(row.draft);
  } catch {
    // JSON でなければ、形が違う値として扱い、下の確かめで落とす。
    json = undefined;
  }
  return field(draftSchema, json, row, "draft");
}

function toPreparation(row: Row): Preparation {
  return {
    id: row.id,
    githubId: row.githubId,
    fullName: row.fullName,
    trigger: field(triggerSchema, row.trigger, row, "trigger"),
    state: field(stateSchema, row.state, row, "state"),
    version: row.version,
    draft: draftOf(row),
    baseSha: row.baseSha,
    sessionId: row.sessionId,
    costUsd: row.costUsd,
    activeMs: row.activeMs,
    failureKind: field(failureKindSchema, row.failureKind, row, "failure_kind"),
    failureDetail: row.failureDetail,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    finishedAt: row.finishedAt,
  };
}

function encodeDraft(draft: ConfigDraft | null): string | null {
  return draft === null ? null : JSON.stringify(draft);
}

/**
 * SQLite に保存する `PreparationRecords` を作る。
 *
 * @param db `openDatabase` で開いた接続。
 * @returns 準備の試みの保存先。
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

    add(preparation) {
      db.insert(repositoryPreparations)
        .values({ ...preparation, draft: encodeDraft(preparation.draft) })
        .run();
    },

    update(id, from, { draft, ...change }) {
      return (
        db
          .update(repositoryPreparations)
          .set({
            ...change,
            ...(draft === undefined ? {} : { draft: encodeDraft(draft) }),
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
