import { usageLimitEndsMs } from "@/server/application/paused-runs";
import type { FactoryStatus } from "@/server/application/ports/factory-status";
import type { Run } from "@/server/application/ports/run-repository";
import {
  type ChangeRequestEntryKind,
  someEntryAnswers,
} from "@/server/domain/change-request";
import type { FactorySettings } from "@/server/domain/factory-settings";
import { activeUsageLimitEndMs } from "@/server/domain/usage-limit";
import { blockingUsageWindow } from "@/server/domain/usage-window";

type RecordedRateLimit = ReturnType<FactoryStatus["lastRateLimit"]>;

/**
 * エージェントを動かすことを控える、利用の理由を決める。
 *
 * 再開は、新しい作業ではなく、進めていた作業の続きなので、使用率では控えない。
 * 修正依頼も、人が自分で頼んだ作業(`human`)なので、使用率では控えない。
 * 利用の上限は、最後の知らせと、利用の上限で一時停止した実行の両方から見る。起こし直してメモリの知らせが消えても、解除まで控えるため。
 * 始めても、同じ上限ですぐ止まるため、人の作業も控える。
 *
 * @param input `rateLimit` は最後に記録した利用の上限の知らせ。`paused` は生きている一時停止の実行。
 *   `human` は、人が頼んだ作業か。`now` は今の時刻。
 * @returns 控える理由。控えなければ undefined。
 */
export function usageIdle(input: {
  readonly rateLimit: RecordedRateLimit;
  readonly settings: FactorySettings;
  readonly paused: readonly Run[];
  readonly human: boolean;
  readonly now: Date;
}): "usage_limited" | "usage_threshold" | undefined {
  const { rateLimit, settings, paused, human, now } = input;
  if (
    activeUsageLimitEndMs(
      usageLimitEndsMs(rateLimit, paused),
      now.getTime(),
    ) !== null
  ) {
    return "usage_limited";
  }
  const windows = rateLimit?.info.windows ?? [];
  if (!human && blockingUsageWindow(windows, settings, now) !== undefined) {
    return "usage_threshold";
  }
  return undefined;
}

/**
 * 人が頼んでいない作業(GitHub のコメントだけの依頼と、ファクトリーが並べた衝突の解消の依頼と、ファクトリーのレビューの指摘の依頼)を、今、始められるかを決める。
 *
 * 着手の確かめと、人の出番の判断(`pull_request_conflicting`)が、この1つの決めを使う。
 * 自動進行が切れているか、使用率が新しく着手しない値以上か、利用の上限に達している間は、始められない。
 *
 * @param input `rateLimit` は最後に記録した利用の上限の知らせ。`paused` は生きている一時停止の実行。`now` は今の時刻。
 * @returns 始められない理由。始められれば undefined。
 */
export function automatedWorkIdle(input: {
  readonly rateLimit: RecordedRateLimit;
  readonly settings: FactorySettings;
  readonly paused: readonly Run[];
  readonly now: Date;
}): "auto_run_off" | "usage_limited" | "usage_threshold" | undefined {
  if (!input.settings.autoRun) return "auto_run_off";
  return usageIdle({ ...input, human: false });
}

/**
 * 並んでいる修正依頼が、今の状態で始まるかを答える。
 *
 * 項目にリポジトリを使ってはいけない印があれば、どの依頼も始まらない。着手の確かめが、依頼の種類より先に断るため。
 * 印がなければ、自動進行にも使用率にもよらず始まる中身(`startsWithoutAutoRun`)を持つ依頼は、そのとおりに始まる。
 * 利用の上限が解けるのを待つ間も、人が頼んだ作業なので、始まるものとして数える。
 * 持たない依頼(GitHub のコメントだけの依頼と、ファクトリーが並べた依頼と、レビューの指摘の依頼)は、人が頼んでいない作業を始められる(`automatedWorkIdle`)ときだけ始まる。
 * 人の出番(`pull_request_conflicting`)と、詳細の衝突の知らせが、同じ答えを使う。
 *
 * @param input `entries` は依頼の中身。`automatedIdle` は `automatedWorkIdle` の答え。`accessBlocked` は、項目にリポジトリを使ってはいけない印があるか。
 */
export function queuedRequestWillStart(input: {
  readonly entries: readonly { readonly kind: ChangeRequestEntryKind }[];
  readonly automatedIdle: ReturnType<typeof automatedWorkIdle>;
  readonly accessBlocked: boolean;
}): boolean {
  // リポジトリを使ってはいけない項目は、人が頼んだ依頼も始まらない。着手の確かめが、先に断る。
  if (input.accessBlocked) return false;
  if (someEntryAnswers("startsWithoutAutoRun", input.entries)) return true;
  return input.automatedIdle === undefined;
}
