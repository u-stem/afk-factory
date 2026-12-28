// 一覧の行の危険度の段階(`listPullRequestRiskTiers`)が、詳細の状況のタブの、回の「危険度」の行(`attemptRiskLine`)と食い違わないことを確かめる。
// 一覧は SQL の1回の読みで、詳細は画面が実行の一覧から決めるので、ここで突き合わせる。
import { describe, expect, test } from "bun:test";

import { attemptRiskLine } from "@/client/features/work-items/lib/run-attempts";
import { RISK_TIERS, type RiskTier } from "@/server/domain/risk-tier";
import { createSqliteRunRepository } from "@/server/infrastructure/db/sqlite-run-repository";
import { createSqliteWorkItemRepository } from "@/server/infrastructure/db/sqlite-work-item-repository";
import { openTestDatabase } from "@/server/infrastructure/db/test-database.test-support";
import { riskLine } from "@/shared/risk-tier-text";

// すべての履歴(1,885通り)を DB に書いて読むので、CI では、ふだんでも3秒ほどかかる。混むと、既定の5秒を超えて落ちた。
const TIMEOUT_MS = 30_000;

const STARTED_AT = new Date("2026-12-01T09:00:00.000Z");

type Seed = {
  readonly prNumber: number | null;
  readonly tier: RiskTier | null;
};

// 実行1回の形の、すべて。PR の番号は、ないものと、2つの PR。
const SEEDS: readonly Seed[] = [null, 7, 8].flatMap((prNumber) =>
  [null, ...RISK_TIERS].map((tier) => ({ prNumber, tier })),
);

// 実行が3回までの、すべての並び。古い順。
const HISTORIES: readonly (readonly Seed[])[] = [
  [],
  ...SEEDS.map((first) => [first]),
  ...SEEDS.flatMap((first) => SEEDS.map((second) => [first, second])),
  ...SEEDS.flatMap((first) =>
    SEEDS.flatMap((second) => SEEDS.map((third) => [first, second, third])),
  ),
];

// 詳細で、今の PR の危険度として読める行。今の PR の回のうち、行を持つ、いちばん新しい回のものである。
function shownRiskLine(
  runs: Parameters<typeof attemptRiskLine>[0],
): string | undefined {
  const prNumber = runs[0]?.prNumber ?? null;
  if (prNumber === null) return undefined;
  return runs
    .filter((run) => run.prNumber === prNumber)
    .map((run) => attemptRiskLine(runs, run.id))
    .find((line) => line !== undefined);
}

// 並びごとにタスクを1つ足し、一覧の読みと、詳細の決め方の答えを返す。
function answers() {
  const db = openTestDatabase();
  try {
    const items = createSqliteWorkItemRepository(db);
    const runs = createSqliteRunRepository(db);
    const ids = HISTORIES.map((_, index) => `item-${index}`);
    db.transaction(() => {
      for (const [index, history] of HISTORIES.entries()) {
        const workItemId = `item-${index}`;
        items.add({
          id: workItemId,
          source: "ui",
          title: "Title",
          kind: "feature",
          description: "",
          productId: null,
          repository: null,
          status: "in_review",
          createdAt: STARTED_AT,
          updatedAt: STARTED_AT,
        });
        for (const [order, seed] of history.entries()) {
          const id = `run-${index}-${order}`;
          runs.add({
            id,
            workItemId,
            attempt: order + 1,
            repository: "acme/web",
            branch: "feature/afk-1",
            startedAt: new Date(STARTED_AT.getTime() + order),
            extensionRepository: null,
            extensionSha: null,
          });
          runs.update(id, {
            prNumber: seed.prNumber,
            ...(seed.tier === null
              ? {}
              : { risk: { tier: seed.tier, reasons: [] } }),
          });
        }
      }
    });
    const tiers = runs.listPullRequestRiskTiers(ids);
    return {
      list: ids.map((id) => {
        const tier = tiers.get(id);
        return tier === undefined ? undefined : riskLine({ tier, reasons: [] });
      }),
      detail: ids.map((id) =>
        shownRiskLine(
          runs.listByWorkItem(id).map(({ id: runId, prNumber, risk }) => ({
            id: runId,
            prNumber,
            risk: risk === null ? null : { tier: risk.tier, reasons: [] },
          })),
        ),
      ),
    };
  } finally {
    db.$client.close();
  }
}

describe("the risk tier of the list and of the detail", () => {
  test(
    "is the same for every history of runs",
    () => {
      const { list, detail } = answers();

      expect(list).toEqual(detail);
    },
    TIMEOUT_MS,
  );
});
