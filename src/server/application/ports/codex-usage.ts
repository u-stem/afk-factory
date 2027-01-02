import type { UsageWindow } from "@/server/domain/usage-window";

/** codex が最後に知らせた、利用の枠。メモリにだけ持ち、サーバーを起こし直すと消える。 */
export interface CodexUsage {
  /**
   * 覚えている枠を返す。
   *
   * @returns 枠と、最後に記録した時刻。まだ記録していなければ null。
   */
  last(): {
    readonly windows: readonly UsageWindow[];
    readonly recordedAt: Date;
  } | null;
  /**
   * 枠を、名前ごとに重ねて覚える。
   *
   * @param windows codex が知らせた枠。空なら、何も変えない。
   */
  record(windows: readonly UsageWindow[]): void;
}
