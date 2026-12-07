import type { LeakScanner } from "@/server/application/ports/leak-scanner";
import type { RunStop } from "@/server/application/run-control";
import { SHORT_SHA_LENGTH } from "@/server/application/run-work-item-context";
import {
  leakFoundDetail,
  prTextLeakDetail,
} from "@/server/domain/leak-findings";

/**
 * push の前の走査の結果。
 *
 * `found` は秘密の値が見つかったこと、`unscanned` は走査を終えられなかったこと。どちらも `detail` は人が読む文。
 * どちらも push してはいけない。どの失敗の種類にするかは、呼ぶ側が決める。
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
  if (result.kind === "found") {
    return {
      kind: "found",
      detail: leakFoundDetail(result.findings, SHORT_SHA_LENGTH, {
        agentRetry: input.agentRetry,
      }),
    };
  }
  if (result.kind === "failed") {
    return { kind: "unscanned", detail: result.detail };
  }
  return { kind: "clean" };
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
  if (result.kind === "found") {
    return {
      kind: "found",
      detail: prTextLeakDetail(result.findings, {
        agentRetry: input.agentRetry,
      }),
    };
  }
  if (result.kind === "failed") {
    return { kind: "unscanned", detail: result.detail };
  }
  return { kind: "clean" };
}
