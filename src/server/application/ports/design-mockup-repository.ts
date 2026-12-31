import type { DesignMockup } from "@/server/domain/design-mockup";

/** 設計に添える画面のモックアップの保存先。書くのは最初の見本だけで、実行ごとに1件である。直した見本は、`MockupRevisionRepository` が書く。 */
export interface DesignMockupRepository {
  /**
   * 見本か、作らなかった理由を記録する。追加だけで、書き換えない。
   *
   * 同じ実行の記録がすでにあれば、実行の ID を添えた例外を投げ、何も書き換えない。人が見て承認した見本と、実装に渡す見本が、ずれないようにするため。
   * 承認した設計にも、同じく例外を投げる。見本を足すと設計の指紋が変わり、承認が効かなくなるため。
   *
   * @param mockup 記録する見本。
   */
  record(mockup: DesignMockup): void;
  /**
   * 実行の、今の見本の記録を返す。直した見本があれば、その最新のもの、なければ最初の見本である。直せなかった直しは、今の見本を変えない。
   *
   * 金額、時間、記録した時刻も、選んだ見本のものである。直した見本があれば、最初の見本のものではない。
   *
   * 読み戻せない行と、保存した指紋が、内容から計算し直した指紋と合わない行は、作れなかった記録(`unreadable_record`)にする。
   *
   * @param runId 実行の ID。
   * @returns 記録。なければ undefined。
   */
  findByRun(runId: string): DesignMockup | undefined;
  /**
   * 最初の見本の起動が使った金額と時間を返す。直した見本があっても、最初の見本のものである。
   *
   * 直しの分を、設計の役割の合計から分けるために使う。
   *
   * @param runId 実行の ID。
   * @returns 金額(米ドル)と時間(ミリ秒)。最初の見本の記録がなければ 0。
   */
  firstUsage(runId: string): {
    readonly costUsd: number;
    readonly activeMs: number;
  };
}
