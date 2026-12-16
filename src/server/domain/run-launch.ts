import type { LaunchLabel } from "@/server/domain/work-log";

/**
 * 実行が、`system/init` まで届いた起動1回の記録。
 *
 * `system/init` の前に終わった起動は、claude の版を知らないので、記録を持たない。
 */
export type RunLaunch = {
  readonly runId: string;
  /** 起動の名前。起動の印(`launchMarkerLine`)に書いたものと同じ。 */
  readonly label: LaunchLabel;
  /** 起動した claude の版。`system/init` が版を知らせなかったときは null。 */
  readonly claudeCodeVersion: string | null;
  /** `system/init` を受けた時刻。 */
  readonly initializedAt: Date;
};

/**
 * 実行の起動が使った claude の版を、重ねずに返す。
 *
 * @param launches 起動した順の記録。
 * @returns 最初に使った順の版。版を知らない起動は含めない。
 */
export function claudeCodeVersionsOf(
  launches: readonly RunLaunch[],
): readonly string[] {
  const versions = new Set<string>();
  for (const { claudeCodeVersion } of launches) {
    if (claudeCodeVersion !== null) versions.add(claudeCodeVersion);
  }
  return [...versions];
}
