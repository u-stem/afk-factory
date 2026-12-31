import type { RunOverview } from "@/server/domain/design-overview";

/** 設計の図解の保存先。実行ごとに1件である。設計と一緒に読むので、読み出しは `RunDesignRepository` が持つ。 */
export interface DesignOverviewRepository {
  /**
   * 描けた図解を記録する。追加だけで、書き換えない。
   *
   * 同じ実行の記録がすでにあれば、実行の ID を添えた例外を投げ、何も書き換えない。人が見ている図解を、途中で変えないためである。
   *
   * @param overview 記録する図解。
   */
  record(overview: RunOverview): void;
}
