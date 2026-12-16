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
  /** 起動の鍵。この起動のモデルの呼び出しの記録(`run_api_calls.launch_key`)と結ぶ。null の意味は、`docs/development/database.md` の `run_launches` にある。 */
  readonly telemetryKey: string | null;
};

/**
 * claude の版として受ける形。
 *
 * 版は CLI が書くが、出力は端末の制御文字や長い文を運べる。
 * そのため、DB と API と端末に出してよい、素直な版の形だけを受ける。
 * 記録するとき(`system/init` を読むとき)と、版で絞る問い合わせを読むときが、同じ形を使う。
 */
export const CLAUDE_CODE_VERSION_PATTERN = /^[0-9A-Za-z.+-]{1,40}$/;

/**
 * claude の版を、重ねずに返す。
 *
 * @param versions 起動した順の版。知らない版は null。
 * @returns 最初に出た順の版。知らない版は含めない。
 */
export function distinctClaudeCodeVersions(
  versions: readonly (string | null)[],
): readonly string[] {
  const distinct = new Set<string>();
  for (const version of versions) {
    if (version !== null) distinct.add(version);
  }
  return [...distinct];
}

/**
 * 実行の起動が使った claude の版を、重ねずに返す。
 *
 * @param launches 起動した順の記録。
 * @returns 最初に使った順の版。版を知らない起動は含めない。
 */
export function claudeCodeVersionsOf(
  launches: readonly RunLaunch[],
): readonly string[] {
  return distinctClaudeCodeVersions(
    launches.map(({ claudeCodeVersion }) => claudeCodeVersion),
  );
}
