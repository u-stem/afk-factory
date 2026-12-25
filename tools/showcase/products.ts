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
import { scheduledCheckItemText } from "@/server/domain/scheduled-check-item";
import {
  NO_STREAKS,
  type ScheduledCheckEnd,
  settleRound,
} from "@/server/domain/scheduled-check-round";
import { createSqliteFactorySettingsRepository } from "@/server/infrastructure/db/sqlite-factory-settings-repository";
import { createSqliteScheduledCheckProblemStore } from "@/server/infrastructure/db/sqlite-scheduled-check-problem-store";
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

type SeededItem = {
  readonly prompt: string;
  readonly exitCode: number;
  readonly output: string;
  /** 人が中止したか。偽なら、着手待ちのまま残る。 */
  readonly canceled: boolean;
};

/** 見本の1回分の結果。作業項目を足した回は `item`、ほかの回は `end` を持つ。 */
type SeededRound = { readonly hoursAgo: number } & (
  | { readonly item: SeededItem }
  | { readonly end: Exclude<ScheduledCheckEnd, { kind: "item_added" }> }
);

const WEEK_HOURS = 7 * 24;

// 定期の確認の流し方。登録(`tools/fakes/origins.ts` の store-web と blog-web)と突き合わせて、行の状態が1つずつ写る。
// 登録だけがある、「ストア」の「リンク切れ」は、まだ設定していない行になる。
const SCHEDULED_CHECKS: readonly (Omit<
  ScheduledCheckSetting,
  "id" | "repositoryId"
> & {
  /** プロダクトの鍵(`PRODUCT_KEYS`)。省くと、store-web を持つ「ストア」。`blog` は、blog-web の確認になる。 */
  readonly product?: "blog";
  /** 流した結果。古い順。省くと、まだ流していない。 */
  readonly rounds?: readonly SeededRound[];
})[] = [
  // 前の回で作業項目を足し、その項目が終わっていない行。「すぐに流す」は断られる。
  {
    name: "依存の脆弱性",
    enabled: true,
    approvedCommand: "bun audit",
    schedule: { cadence: "weekly", weekday: 1, minuteOfDay: 9 * 60 },
    passGhLogin: false,
    // 結果が、いくつも並ぶ。
    rounds: [
      { end: { kind: "passed" }, hoursAgo: 50 + WEEK_HOURS * 3 },
      {
        end: { kind: "cannot_run", reason: "setup_failed" },
        hoursAgo: 50 + WEEK_HOURS * 2,
      },
      { end: { kind: "passed" }, hoursAgo: 50 + WEEK_HOURS },
      {
        hoursAgo: 50,
        item: {
          prompt: "脆弱性のある依存を、直った版へ上げてください。",
          exitCode: 1,
          output:
            "hono  <4.9.7\n  high: Body limit middleware bypass\n\n1 vulnerability (1 high)",
          canceled: false,
        },
      },
    ],
  },
  // 前の回で足した作業項目を、人が中止した行。コマンドは、見本でもすぐに成功する。
  {
    name: "行末の空白",
    enabled: true,
    approvedCommand: "git diff --check HEAD",
    schedule: { cadence: "daily", minuteOfDay: 8 * 60 },
    passGhLogin: false,
    rounds: [
      {
        hoursAgo: 20,
        item: {
          prompt: "行末の空白を消してください。",
          exitCode: 2,
          output: "docs/setup.md:12: trailing whitespace.",
          canceled: true,
        },
      },
    ],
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
    rounds: [
      { end: { kind: "cannot_run", reason: "setup_failed" }, hoursAgo: 30 },
    ],
  },
  // ほかのプロダクトの、「ストア」の確認と同じ名前の行。動かせなかったので、人の手が要る。
  {
    product: "blog",
    name: "リンク切れ",
    enabled: true,
    approvedCommand: "bun run check:links",
    schedule: { cadence: "weekly", weekday: 3, minuteOfDay: 10 * 60 },
    passGhLogin: false,
    rounds: [
      { end: { kind: "cannot_run", reason: "not_started" }, hoursAgo: 26 },
    ],
  },
];

// 動いている回が見つけた問題を、流すユースケースと同じ保存先で、作業項目として足し、その ID を返す。
function seedFoundProblem(
  context: ShowcaseContext,
  check: { readonly name: string; readonly approvedCommand: string },
  round: { readonly attemptId: string; readonly hoursAgo: number },
  { prompt, exitCode, output, canceled }: SeededItem,
): string {
  const key = `scheduled-check:${check.name}`;
  const item = context.newItem(key, {
    ...scheduledCheckItemText(
      { name: check.name, prompt, command: check.approvedCommand },
      { exitCode, output, scan: "clean" },
      () => stableId("nonce", key),
    ),
    kind: "chore",
    product: "store",
    repository: "acme/store-web",
    source: "scheduled_check",
    patternJudged: true,
    createdAgoMinutes: round.hoursAgo * 60,
  });
  const added = createSqliteScheduledCheckProblemStore(context.db).add({
    id: stableId("scheduled-check-problem", check.name),
    attemptId: round.attemptId,
    command: check.approvedCommand,
    comparable: output,
    item,
  });
  if (added !== "item_added") throw new Error(`Could not add ${key}`);
  context.register(key, item.id);
  if (canceled) {
    context.move(key, "todo", "canceled", {
      reason: "cancel",
      actor: "human",
      agoMinutes: round.hoursAgo * 60 - 30,
    });
  }
  return item.id;
}

/**
 * 「ストア」の store-web と「ブログ」の blog-web に、定期の確認の流し方と、見つけた問題の作業項目を足す。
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
  for (const {
    rounds: seeded = [],
    product = "store",
    ...check
  } of SCHEDULED_CHECKS) {
    // 同じ名前の確認があるので、「ストア」のほかは、プロダクトの鍵を添える。
    const key = product === "store" ? check.name : `${product}:${check.name}`;
    const id = stableId("scheduled-check", key);
    const saved = store.save({
      ...check,
      id,
      productId: stableId("product", product),
      repositoryId: stableId("repository", `${product}:acme/${product}-web`),
      nextDueAt: null,
    });
    if (saved !== "saved") throw new Error(`Could not save ${check.name}`);
    for (const round of seeded) {
      const { hoursAgo } = round;
      const finishedAt = new Date(
        context.now.getTime() - hoursAgo * 60 * 60 * 1000,
      );
      const attemptId = stableId("scheduled-check-round", `${key}:${hoursAgo}`);
      rounds.begin(id, {
        id: attemptId,
        at: finishedAt,
        nextDueAt: nextDueAt(timing, check.schedule),
      });
      const end: ScheduledCheckEnd =
        "end" in round
          ? round.end
          : {
              kind: "item_added",
              workItemId: seedFoundProblem(
                context,
                check,
                { attemptId, hoursAgo },
                round.item,
              ),
            };
      rounds.settle(
        attemptId,
        settleRound(end, NO_STREAKS, check.schedule.cadence),
        finishedAt,
      );
      rounds.release(attemptId);
    }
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
