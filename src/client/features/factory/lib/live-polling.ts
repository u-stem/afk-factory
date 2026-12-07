import type { Factory } from "@/client/features/factory/api/factory-api";

/** 作業が進んでいる間に、ファクトリーの状態を読み直す間隔(ミリ秒)。 */
export const LIVE_POLLING_INTERVAL_MS = 5 * 1000;

/**
 * 5秒ごとに読み直すか。ファクトリーが読めていなければ読み直さない。
 *
 * 自動進行が入っているか、実行か案作りが進んでいるか(頼んだ案作りを待つ間を含む)、一時停止か確認待ちの項目があるか、
 * PR の確認を待つリポジトリの準備があるときは、画面の外で状態が変わりうるので読み直す。
 *
 * @param factory ルートの loader が読んだファクトリーの状態。一度も読めていなければ null。
 * @returns 読み直すなら true。
 */
export function shouldPoll(factory: Factory | null): boolean {
  if (factory === null) return false;
  return (
    factory.settings.autoRun ||
    factory.running ||
    factory.pausedCount > 0 ||
    factory.inReviewCount > 0 ||
    factory.preparationsInReview > 0
  );
}
