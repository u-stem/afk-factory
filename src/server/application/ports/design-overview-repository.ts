import type { RunOverview } from "@/server/domain/design-overview";

/** 設計の要点の保存先。実行ごとに1件である。設計と一緒に読むので、読み出しは `RunDesignRepository` が持つ。 */
export interface DesignOverviewRepository {
  /**
   * まとめた要点を記録する。
   *
   * 同じ実行の読み戻せる記録がすでにあれば、実行の ID を添えた例外を投げ、何も書き換えない。人が見ている要点を、途中で変えないためである。
   * 読み戻せない記録(要点の形を替える前のものなど)は、画面に出ていないので、置き換える。
   *
   * @param overview 記録する要点。
   */
  record(overview: RunOverview): void;
}
