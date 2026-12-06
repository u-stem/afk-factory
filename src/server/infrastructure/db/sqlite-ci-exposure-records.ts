import { and, asc, eq, isNull, type SQL } from "drizzle-orm";
import { z } from "zod";

import type {
  CiExposureRecords,
  CiRepositoryRecord,
} from "@/server/application/ports/ci-exposure-records";
import {
  BASE_CONTEXT_TRIGGERS,
  CI_ACCEPTANCE_CHOICES,
  type CiAcceptanceChoice,
  type CiExposureCheck,
  type CiFinding,
  ENVIRONMENT_CI_SOURCES,
  latestAcceptance,
  REPOSITORY_CI_SOURCES,
  WORKFLOW_FILES_SOURCE,
} from "@/server/domain/ci-exposure";
import type { AppDatabase } from "@/server/infrastructure/db/open-database";
import {
  products,
  repositories,
  repositoryCiAcceptances,
} from "@/server/infrastructure/db/schema";

// 見つかったものの一覧の形。DB には JSON の文字列で持つので、読み戻すときに確かめる。
// 型は domain の `CiFinding` に結ぶ。項目の名前や型が変わったら、ここが型検査で落ちる。
const findingsSchema: z.ZodType<CiFinding[]> = z.array(
  z.union([
    z.object({ kind: z.literal("repository_secret"), name: z.string() }),
    z.object({ kind: z.literal("organization_secret"), name: z.string() }),
    z.object({
      kind: z.literal("environment_secret"),
      environment: z.string(),
      name: z.string(),
    }),
    z.object({ kind: z.literal("token_write") }),
    z.object({ kind: z.literal("can_approve_reviews") }),
    z.object({
      kind: z.literal("unreadable"),
      source: z.enum(REPOSITORY_CI_SOURCES),
      environment: z.null(),
    }),
    z.object({
      kind: z.literal("unreadable"),
      source: z.enum(ENVIRONMENT_CI_SOURCES),
      environment: z.string(),
    }),
    z.object({
      kind: z.literal("base_context_workflow"),
      path: z.string(),
      trigger: z.enum(BASE_CONTEXT_TRIGGERS),
    }),
    z.object({
      kind: z.literal("unreadable"),
      source: z.literal(WORKFLOW_FILES_SOURCE),
      environment: z.null(),
      path: z.string(),
    }),
  ]),
);

// JSON の文字列を、見つかったものの一覧として読む。読めなければ、行を名指しして止める。API は 500 を返す。
function parseFindings(text: string, row: string): CiFinding[] {
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    json = undefined;
  }
  const parsed = findingsSchema.safeParse(json);
  if (!parsed.success)
    throw new Error(`Invalid ${row}: findings invalid_value`);
  return parsed.data;
}

const choiceSchema = z.enum(CI_ACCEPTANCE_CHOICES);

// 受け入れの選び方を読む。知らない値なら、行を名指しして止める。API は 500 を返す。
function parseChoice(value: string, id: string): CiAcceptanceChoice {
  const parsed = choiceSchema.safeParse(value);
  if (!parsed.success) {
    throw new Error(`Invalid CI acceptance row ${id}: choice invalid_value`);
  }
  return parsed.data;
}

// 記録した結果を読み戻す。一覧か時刻のどちらかがなければ、まだ調べていないものとする。
function checkOf(row: {
  readonly id: string;
  readonly ciExposure: string | null;
  readonly ciCheckedAt: Date | null;
  readonly ciActionsEnabled: boolean | null;
}): CiExposureCheck | null {
  if (row.ciExposure === null || row.ciCheckedAt === null) return null;
  // 列を足す前に調べた行は NULL で、有効とみなす。CI のファイルの変更を止める側に倒すため。
  return {
    findings: parseFindings(row.ciExposure, `repository row ${row.id}`),
    checkedAt: row.ciCheckedAt,
    actionsEnabled: row.ciActionsEnabled ?? true,
  };
}

/**
 * SQLite に保存する `CiExposureRecords` を作る。
 *
 * @param db `openDatabase` で開いた接続。
 * @returns CI の状態の記録と、受け入れの保存先。
 */
export function createSqliteCiExposureRecords(
  db: AppDatabase,
): CiExposureRecords {
  // 生きているプロダクトの、リポジトリの行を読む。`filter` で1行に絞る。
  function repositoryRows(productId: string, filter: SQL | undefined) {
    return db
      .select({
        id: repositories.id,
        productId: repositories.productId,
        fullName: repositories.fullName,
        githubId: repositories.githubId,
        ciExposure: repositories.ciExposure,
        ciCheckedAt: repositories.ciCheckedAt,
        ciActionsEnabled: repositories.ciActionsEnabled,
      })
      .from(repositories)
      .innerJoin(
        products,
        and(
          eq(products.id, repositories.productId),
          isNull(products.deletedAt),
        ),
      )
      .where(and(eq(repositories.productId, productId), filter))
      .all();
  }

  // プロダクトの受け入れを、古い順に読む。`latestAcceptance` が、後ろから選ぶため。
  function acceptancesOf(productId: string) {
    return db
      .select()
      .from(repositoryCiAcceptances)
      .where(eq(repositoryCiAcceptances.productId, productId))
      .orderBy(
        asc(repositoryCiAcceptances.decidedAt),
        asc(repositoryCiAcceptances.id),
      )
      .all()
      .map((row) => ({
        fullName: row.fullName,
        githubId: row.githubId,
        accepted: parseFindings(row.accepted, `CI acceptance row ${row.id}`),
        decidedAt: row.decidedAt,
        choice: parseChoice(row.choice, row.id),
      }));
  }

  function toRecord(
    row: ReturnType<typeof repositoryRows>[number],
    acceptances: ReturnType<typeof acceptancesOf>,
  ): CiRepositoryRecord {
    const latest = latestAcceptance(row, acceptances);
    return {
      repository: {
        id: row.id,
        productId: row.productId,
        fullName: row.fullName,
        githubId: row.githubId,
      },
      check: checkOf(row),
      acceptance:
        latest === undefined
          ? null
          : {
              accepted: latest.accepted,
              decidedAt: latest.decidedAt,
              choice: latest.choice,
            },
    };
  }

  function findOne(
    productId: string,
    filter: SQL,
  ): CiRepositoryRecord | undefined {
    const [row] = repositoryRows(productId, filter);
    return row === undefined
      ? undefined
      : toRecord(row, acceptancesOf(productId));
  }

  return {
    find: (productId, repositoryId) =>
      findOne(productId, eq(repositories.id, repositoryId)),

    findByName: (productId, fullName) =>
      findOne(productId, eq(repositories.fullName, fullName)),

    listByProduct(productId) {
      const acceptances = acceptancesOf(productId);
      return new Map(
        repositoryRows(productId, undefined).map((row) => [
          row.id,
          toRecord(row, acceptances),
        ]),
      );
    },

    recordCheck(repositoryId, check) {
      db.update(repositories)
        .set({
          ciExposure: JSON.stringify(check.findings),
          ciCheckedAt: check.checkedAt,
          ciActionsEnabled: check.actionsEnabled,
        })
        .where(eq(repositories.id, repositoryId))
        .run();
    },

    addAcceptance(acceptance) {
      db.insert(repositoryCiAcceptances)
        .values({
          id: acceptance.id,
          productId: acceptance.productId,
          githubId: acceptance.githubId,
          fullName: acceptance.fullName,
          choice: acceptance.choice,
          accepted: JSON.stringify(acceptance.accepted),
          decidedAt: acceptance.decidedAt,
        })
        .run();
    },
  };
}
