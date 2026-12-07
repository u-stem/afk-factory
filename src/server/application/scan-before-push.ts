import type { LeakScanner } from "@/server/application/ports/leak-scanner";
import type { RunStop } from "@/server/application/run-control";
import {
  leakFoundDetail,
  prTextLeakDetail,
} from "@/server/domain/leak-findings";
import { SHORT_SHA_LENGTH } from "@/server/domain/short-sha";

/**
 * push の前の走査の結果。
 *
 * `found` は秘密の値が見つかったこと、`unscanned` は走査を終えられなかったこと。どちらも `detail` は人が読む文。
 * どちらも push してはいけない。どの失敗の種類にするかは、呼ぶ側が決める。
 * 呼ぶ側は、`clean` のときだけ先へ進む。結果の種類を足したら、ここで写すまで型検査が通らない(関数の末尾に値を返さない道が残るため)。
 */
export type LeakVerdict =
  | { readonly kind: "clean" }
  | { readonly kind: "found"; readonly detail: string }
  | { readonly kind: "unscanned"; readonly detail: string };

/**
 * push するコミットを、秘密の値の走査にかける。
 *
 * 止められた走査は `failed` を返すので、結果を読む前に止める合図を確かめる(`RunStop.check`)。止まっていれば `RunStopped` を投げる。
 * 作業項目の実行と、準備の確かめが、同じ手順で push の前に使う。
 *
 * @param leaks 秘密の値の走査。
 * @param stop 走査の間も受ける、止める合図。
 * @param input `fullName` は走査するリポジトリ。`from` の後から `to` までを走査する。`agentRetry` は、見つかったときの詳細に、やり直すとエージェントが書き直すことを添えるか。
 * @returns 走査の結果。
 */
export async function scanCommits(
  leaks: Pick<LeakScanner, "scan">,
  stop: RunStop,
  input: {
    readonly fullName: string;
    readonly from: string;
    readonly to: string;
    readonly agentRetry: boolean;
  },
): Promise<LeakVerdict> {
  const result = await leaks.scan({
    fullName: input.fullName,
    from: input.from,
    to: input.to,
    signal: stop.signal,
  });
  stop.check();
  switch (result.kind) {
    case "clean":
      return { kind: "clean" };
    case "found":
      return {
        kind: "found",
        detail: leakFoundDetail(result.findings, SHORT_SHA_LENGTH, {
          agentRetry: input.agentRetry,
        }),
      };
    case "failed":
      return { kind: "unscanned", detail: result.detail };
  }
}

/**
 * PR の題と本文を、秘密の値の走査にかける。
 *
 * 止める合図の扱いと、返す形は `scanCommits` と同じ。
 *
 * @param leaks 秘密の値の走査。
 * @param stop 走査の間も受ける、止める合図。
 * @param input `title` と `body` は走査する文。`agentRetry` は、見つかったときの詳細に、やり直すとエージェントが書き直すことを添えるか。
 * @returns 走査の結果。
 */
export async function scanPullRequestText(
  leaks: Pick<LeakScanner, "scanText">,
  stop: RunStop,
  input: {
    readonly title: string;
    readonly body: string;
    readonly agentRetry: boolean;
  },
): Promise<LeakVerdict> {
  const result = await leaks.scanText({
    title: input.title,
    body: input.body,
    signal: stop.signal,
  });
  stop.check();
  switch (result.kind) {
    case "clean":
      return { kind: "clean" };
    case "found":
      return {
        kind: "found",
        detail: prTextLeakDetail(result.findings, {
          agentRetry: input.agentRetry,
        }),
      };
    case "failed":
      return { kind: "unscanned", detail: result.detail };
  }
}
