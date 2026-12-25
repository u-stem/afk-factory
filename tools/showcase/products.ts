/**
 * 見本のプロダクトとリポジトリと設定。
 *
 * 並びと名前は、`seed.ts` の `SEED_PRODUCTS` と同じにする。
 * ここでも、自動実行は切にしたままにする。見本を開くサーバーが、作業を始めないため。
 */

import { fakeNodeId } from "@tools/fakes/fake-gh";
import { SEED_PRODUCTS } from "@tools/showcase/seed";

import { nextDueAt } from "@/server/application/scheduled-check-time";
import type { ScheduledCheckSetting } from "@/server/domain/scheduled-check";
import {
  NO_STREAKS,
  type ScheduledCheckEnd,
  settleRound,
} from "@/server/domain/scheduled-check-round";
import { createSqliteFactorySettingsRepository } from "@/server/infrastructure/db/sqlite-factory-settings-repository";
import { createSqliteScheduledCheckRoundStore } from "@/server/infrastructure/db/sqlite-scheduled-check-round-store";
import { createSqliteScheduledCheckStore } from "@/server/infrastructure/db/sqlite-scheduled-check-store";
import { systemCalendar } from "@/server/infrastructure/system-calendar";

import { type ShowcaseContext, stableId } from "./context";

/** 見本のプロダクトの鍵。`SEED_PRODUCTS` の並びと同じ。 */
export const PRODUCT_KEYS = ["first", "blog", "store"] as const;

/**
 * 見本に、プロダクトとリポジトリと拡張リポジトリを足す。
 *
 * リポジトリの確かめの結果は、すべて使ってよい(`ok`)で書く。
 * 確かめ直しは、サーバーが偽の gh を通して行う。
 *
 * @param context 見本を書く道具。
 */
export function seedProducts(context: ShowcaseContext): void {
  const { products, ago } = context;
  SEED_PRODUCTS.forEach((seed, index) => {
    const key = PRODUCT_KEYS[index];
    if (key === undefined) throw new Error("Too many seed products");
    const id = stableId("product", key);
    // 古いものから足すので、サイドバーの並びは、足した順になる。
    const createdAt = ago(60 * 24 * 40 - index);
    const added = products.add({
      id,
      name: seed.name,
      createdAt,
      updatedAt: createdAt,
    });
    if (added !== "added") throw new Error(`Could not add ${seed.name}`);
    context.ids.products[key] = id;
    for (const fullName of seed.repositories) {
      const repositoryId = stableId("repository", `${key}:${fullName}`);
      const result = products.addRepository({
        id: repositoryId,
        productId: id,
        fullName,
        githubId: fakeNodeId(fullName),
        createdAt,
      });
      if (result !== "added") throw new Error(`Could not add ${fullName}`);
      products.recordRepositoryCheck(repositoryId, {
        check: { result: "ok", checkedAt: context.now },
        identity: null,
      });
    }
    if (seed.extension !== undefined) {
      const result = products.setExtension(id, {
        fullName: seed.extension,
        githubId: fakeNodeId(seed.extension),
      });
      if (result !== "set") throw new Error(`Could not tie ${seed.extension}`);
    }
    if (seed.issueLabelPrefix !== undefined) {
      products.setIssueLabelPrefix(id, seed.issueLabelPrefix);
    }
    if (seed.timeLimitMinutes !== undefined) {
      products.setRunLimits(id, { timeLimitMinutes: seed.timeLimitMinutes });
    }
  });
}

// 定期の確認の流し方。登録(`tools/fakes/origins.ts` の store-web)と突き合わせて、行の状態が1つずつ写る。
// 登録だけがある「リンク切れ」は、まだ設定していない行になる。
const SCHEDULED_CHECKS: readonly (Omit<
  ScheduledCheckSetting,
  "id" | "repositoryId"
> & {
  /** 最後に流した結果。省くと、まだ流していない。 */
  readonly last?: {
    readonly end: ScheduledCheckEnd;
    readonly hoursAgo: number;
  };
})[] = [
  // 設定してある行。
  {
    name: "依存の脆弱性",
    enabled: true,
    approvedCommand: "bun audit",
    schedule: { cadence: "weekly", weekday: 1, minuteOfDay: 9 * 60 },
    passGhLogin: false,
    last: { end: { kind: "passed" }, hoursAgo: 50 },
  },
  // 前の回で問題があった行。コマンドは、見本でもすぐに成功する。
  {
    name: "行末の空白",
    enabled: true,
    approvedCommand: "git diff --check HEAD",
    schedule: { cadence: "daily", minuteOfDay: 8 * 60 },
    passGhLogin: false,
    last: { end: { kind: "problem" }, hoursAgo: 20 },
  },
  // 認めた後に、ファイルのコマンドが変わった行。
  {
    name: "決済の API との契約",
    enabled: true,
    approvedCommand: "bun run contract --provider payments",
    schedule: { cadence: "monthly", monthDay: 31, minuteOfDay: 7 * 60 + 30 },
    passGhLogin: true,
  },
  // ファイルから消えた行。前の回は、動かせなかった。
  {
    name: "古い画像の検査",
    enabled: true,
    approvedCommand: "bun run check:images",
    schedule: { cadence: "daily", minuteOfDay: 6 * 60 },
    passGhLogin: false,
    last: {
      end: { kind: "cannot_run", reason: "setup_failed" },
      hoursAgo: 30,
    },
  },
];

/**
 * 「ストア」の store-web に、定期の確認の流し方を足す。
 *
 * 次に流す時刻は、結果のある行だけに置く。見本を開いている間に来れば、サーバーが本当に流す。
 * ほかの行は、時刻を持たないので、「すぐに流す」を押すまで流れない。
 *
 * @param context 見本を書く道具。`seedProducts` の後に呼ぶ。
 */
export function seedScheduledChecks(context: ShowcaseContext): void {
  const store = createSqliteScheduledCheckStore(context.db, {
    clock: { now: () => context.now },
    entry: "api",
  });
  const rounds = createSqliteScheduledCheckRoundStore(context.db);
  const timing = {
    calendar: systemCalendar,
    clock: { now: () => context.now },
  };
  for (const { last, ...check } of SCHEDULED_CHECKS) {
    const id = stableId("scheduled-check", check.name);
    const saved = store.save({
      ...check,
      id,
      productId: stableId("product", "store"),
      repositoryId: stableId("repository", "store:acme/store-web"),
      nextDueAt: null,
    });
    if (saved !== "saved") throw new Error(`Could not save ${check.name}`);
    if (last === undefined) continue;
    const finishedAt = new Date(
      context.now.getTime() - last.hoursAgo * 60 * 60 * 1000,
    );
    const attemptId = stableId("scheduled-check-round", check.name);
    rounds.begin(id, {
      id: attemptId,
      at: finishedAt,
      nextDueAt: nextDueAt(timing, check.schedule),
    });
    const { cadence } = check.schedule;
    rounds.settle(
      attemptId,
      settleRound(last.end, NO_STREAKS, cadence),
      finishedAt,
    );
    rounds.release(attemptId);
  }
}

/**
 * 見本のファクトリー全体の設定を書く。
 *
 * 自動実行は切のままにする。設定の画面が、切の状態で出る。
 * PR 前のレビューを入れ、確認待ちの上限を広げ、同時に進める実行を2つにする。ほかの設定は、既定のままにする。
 * 監査(`mergedAudit`)も切のままである。入れると、サーバーが監査の項目を足してしまう。
 *
 * @param context 見本を書く道具。
 */
export function seedSettings(context: ShowcaseContext): void {
  const settings = createSqliteFactorySettingsRepository(context.db, {
    clock: { now: () => context.now },
  });
  settings.update(
    {
      autoRun: false,
      prePrReview: true,
      reviewBacklogLimit: 5,
      parallelRuns: 2,
    },
    "factory",
  );
}
