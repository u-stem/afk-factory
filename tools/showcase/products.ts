/**
 * 見本のプロダクトとリポジトリと設定。
 *
 * 並びと名前は、`seed.ts` の `SEED_PRODUCTS` と同じにする。
 * ここでも、自動実行は切にしたままにする。見本を開くサーバーが、作業を始めないため。
 */

import { fakeNodeId } from "@tools/fakes/fake-gh";
import { SEED_PRODUCTS } from "@tools/showcase/seed";

import type { ScheduledCheckSetting } from "@/server/domain/scheduled-check";
import { createSqliteFactorySettingsRepository } from "@/server/infrastructure/db/sqlite-factory-settings-repository";
import { createSqliteScheduledCheckStore } from "@/server/infrastructure/db/sqlite-scheduled-check-store";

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
const SCHEDULED_CHECKS: readonly Omit<
  ScheduledCheckSetting,
  "id" | "repositoryId"
>[] = [
  // 設定してある行。
  {
    name: "依存の脆弱性",
    enabled: true,
    approvedCommand: "bun audit",
    schedule: { cadence: "weekly", weekday: 1, minuteOfDay: 9 * 60 },
    passGhLogin: false,
  },
  // 認めた後に、ファイルのコマンドが変わった行。
  {
    name: "決済の API との契約",
    enabled: true,
    approvedCommand: "bun run contract --provider payments",
    schedule: { cadence: "monthly", monthDay: 31, minuteOfDay: 7 * 60 + 30 },
    passGhLogin: true,
  },
  // ファイルから消えた行。
  {
    name: "古い画像の検査",
    enabled: true,
    approvedCommand: "bun run check:images",
    schedule: { cadence: "daily", minuteOfDay: 6 * 60 },
    passGhLogin: false,
  },
];

/**
 * 「ストア」の store-web に、定期の確認の流し方を足す。
 *
 * まだ何も流れないので、入にしてもコマンドは動かない。
 *
 * @param context 見本を書く道具。`seedProducts` の後に呼ぶ。
 */
export function seedScheduledChecks(context: ShowcaseContext): void {
  const store = createSqliteScheduledCheckStore(context.db, {
    clock: { now: () => context.now },
    entry: "api",
  });
  for (const check of SCHEDULED_CHECKS) {
    const saved = store.save({
      ...check,
      id: stableId("scheduled-check", check.name),
      productId: stableId("product", "store"),
      repositoryId: stableId("repository", "store:acme/store-web"),
      nextDueAt: null,
    });
    if (saved !== "saved") throw new Error(`Could not save ${check.name}`);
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
