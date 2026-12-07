import type { Factory } from "@/client/features/factory/api/factory-api";

/** 作業が進んでいる間に、ファクトリーの状態を読み直す間隔(ミリ秒)。 */
export const LIVE_POLLING_INTERVAL_MS = 5 * 1000;

/**
 * 前の内容を出している状態(読み直しの失敗)が、この時間より長く続いたときだけ、ファクトリーの知らせに出す。
 *
 * 5秒ごとの読み直しが1回だけ失敗し、次で成功したときに、知らせが出入りして、画面全体が知らせの高さだけ下がって戻るのを防ぐ。
 * 読み直しの間隔に、要求の遅れの余裕(3秒)を足した値にする。間隔より短いと、次の読み直しの前に出てしまう。
 * 失敗の回数ではなく時間で決める。読み直しの間隔が変わっても、「出すまでに待つ長さ」が変わらないため。
 */
export const STALE_NOTICE_DELAY_MS = LIVE_POLLING_INTERVAL_MS + 3 * 1000;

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
