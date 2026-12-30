/**
 * 画面の「統計」だけが使う、PR と実行の数字の名前。大きな数字、推移の凡例、表の列が、同じ名前で呼ぶ。
 *
 * 割合の数字は、「%」と「7 / 12」の形が割合だと言うので、名前に「割合」を付けない。
 * `afktory metrics` と同じ名前で呼ぶものは、`src/shared/metrics-text.ts` の `METRIC_LABELS` にある。
 */
export const STAT_LABELS = {
  mergedCount: "マージした PR",
  closedCount: "閉じた PR",
  laterDefects: "後からの不具合",
  postMergeCiFailures: "マージ後の CI 失敗",
  stoppedRuns: "止まった実行",
} as const;

/** 止まった実行がない期間に、推移と、理由の箱の、どちらにも出す文。 */
export const NO_STOPPED_RUNS_TEXT = `この期間に${STAT_LABELS.stoppedRuns}はありません。`;
