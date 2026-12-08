import { and, asc, desc, eq, isNull, sql } from "drizzle-orm";
import { z } from "zod";

import type { PreparationRecords } from "@/server/application/ports/preparation-records";
import {
  type ApprovedConfig,
  type ConfigDraft,
  FACTORY_EXCLUSION_RULES,
} from "@/server/domain/config-draft";
import {
  type PreparationNotice,
  PUBLISH_FAILURE_REASONS,
  VERIFICATION_PHASES,
  type VerificationRecord,
} from "@/server/domain/preparation-verification";
import type { RepositoryOwner } from "@/server/domain/repository-identity";
import {
  compareByAge,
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
    z.discriminatedUnion("by", [
      z.object({ by: z.literal("agent"), run: z.string(), reason: z.string() }),
      z.object({
        by: z.literal("factory"),
        // 決まりを持たない古い案は、シェルの記号の決まりだけで外していた。
        rule: z.enum(FACTORY_EXCLUSION_RULES).default("shell_symbols"),
        run: z.string(),
        reason: z.string(),
      }),
    ]),
  ),
  removedChecks: z.array(z.string()),
  // 判断が要る点を持たない古い案は、点がないものとして読む。
  reviewPoints: z.array(z.string()).default([]),
  // `CLAUDE.md` の案を持たない古い案は、足さないものとして読む。
  claudeMd: z.string().nullable().default(null),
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

// 承認した設定。型は domain の `ApprovedConfig` に結ぶ。
const approvalSchema: z.ZodType<ApprovedConfig> = z.object({
  setup: z.array(z.string()),
  checks: z.array(z.object({ name: z.string(), run: z.string() })),
  prTemplate: z.string().nullable(),
  protectedPaths: z.array(z.string()),
});

const phaseSchema = z.enum(VERIFICATION_PHASES);

// 確かめの記録。型は domain の `VerificationRecord` に結ぶ。
const verificationSchema: z.ZodType<VerificationRecord> = z.object({
  commands: z.array(
    z.object({
      phase: phaseSchema,
      name: z.string().nullable(),
      run: z.string(),
      ok: z.boolean(),
    }),
  ),
  // `CLAUDE.md` の結果を持たない古い記録は、承認になかったものとして読む。
  claudeMd: z
    .discriminatedUnion("kind", [
      z.object({ kind: z.literal("added") }),
      z.object({ kind: z.literal("exists"), path: z.string() }),
      z.object({ kind: z.literal("ignored") }),
      z.object({ kind: z.literal("dropped") }),
      z.object({ kind: z.literal("none") }),
    ])
    .default({ kind: "none" }),
});

// 知らせ。型は domain の `PreparationNotice` に結ぶ。
const noticeSchema: z.ZodType<PreparationNotice> = z.discriminatedUnion(
  "kind",
  [
    z.object({
      kind: z.literal("check_failed"),
      phase: phaseSchema,
      name: z.string().nullable(),
      run: z.string(),
      outputTail: z.string(),
    }),
    z.object({
      kind: z.literal("leftover"),
      phase: phaseSchema,
      paths: z.array(z.string()),
      truncated: z.boolean(),
    }),
    z.object({
      kind: z.literal("changed"),
      paths: z.array(z.string()),
      truncated: z.boolean(),
    }),
    z.object({ kind: z.literal("interrupted") }),
    z.object({ kind: z.literal("unsynced") }),
    z.object({
      kind: z.literal("publish_failed"),
      reason: z.enum(PUBLISH_FAILURE_REASONS),
      detail: z.string().nullable(),
    }),
    z.object({ kind: z.literal("unexpected") }),
  ],
);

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
