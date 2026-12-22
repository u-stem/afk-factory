import { z } from "zod";

import type { Transport } from "@/cli/client";
import type { ServerAnswer } from "@/cli/service/host";
import { isCommit, isReleaseTag } from "@/cli/version";

// サーバーの答えを待つ時間の上限(ミリ秒)。
// サーバーは、ログインの状態を読む間、`GET /api/factory` の答えを5秒まで待たせることがある(`API_LOGIN_TIMEOUT_MS`)。
export const PROBE_TIMEOUT_MS = 8000;

// 読むのは、実行が進行中か、何か動いているか(`inFlight`)と、版だけである。形の合わない版は、使わない。
// `running` がない答えは、ファクトリーのサーバーの答えとして読まない。
// `inFlight` は、新しいサーバーだけが知らせる。ないときは、古いサーバーなので、`running` で代える。
const Body = z.object({
  running: z.boolean(),
  inFlight: z.boolean().optional(),
  version: z.object({ tag: z.unknown(), commit: z.unknown() }).optional(),
});

function known(
  value: unknown,
  fits: (text: string) => boolean,
): string | undefined {
  return typeof value === "string" && fits(value) ? value : undefined;
}

/** `probeServer` のオプション。 */
type ProbeOptions = {
  /** そのポートで、待ち受けがあるか。なければ、`none` を返す。 */
  readonly isHeld: (port: number) => Promise<boolean>;
  readonly timeoutMs?: number;
};

/**
 * 127.0.0.1 の、そのポートのサーバーに、状態を問い合わせる。
 *
 * つなぐのを拒まれたときだけ、`none`(サーバーはいない)にする。
 * 時間内に答えないとき(`timeout`)と、5xx か途中で切れた答えのとき(`error`)と、アクセスキーを断られたとき(`unauthorized`)と、
 * ファクトリーのサーバーでないと分かる答えのとき(`not-factory`)は、`unknown` にする。
 * 止める前の確かめは、`unknown` を「分からない」として扱い、止めない。
 *
 * @param port 問い合わせるポート。
 * @param transport HTTP を送る関数。
 * @param options `isHeld` は待ち受けの有無を調べる関数。`timeoutMs` は待つ時間の上限(ミリ秒)。
 */
export async function probeServer(
  port: number,
  transport: Transport,
  options: ProbeOptions,
): Promise<ServerAnswer> {
  if (!(await options.isHeld(port))) return { kind: "none" };
  try {
    const response = await transport(`http://127.0.0.1:${port}/api/factory`, {
      signal: AbortSignal.timeout(options.timeoutMs ?? PROBE_TIMEOUT_MS),
    });
    // 401 は、アクセスキーが違うファクトリーのサーバーの答えである。
    if (response.status === 401) {
      return { kind: "unknown", reason: "unauthorized" };
    }
    // 5xx は、ファクトリーのサーバーの失敗かもしれない。ほかの 4xx は、別のサーバーの答えである。
    if (!response.ok) {
      return {
        kind: "unknown",
        reason: response.status >= 500 ? "error" : "not-factory",
      };
    }
    const body = Body.safeParse(await response.json());
    if (!body.success) return { kind: "unknown", reason: "not-factory" };
    return {
      kind: "factory",
      running: body.data.running,
      inFlight: body.data.inFlight ?? body.data.running,
      tag: known(body.data.version?.tag, isReleaseTag),
      commit: known(body.data.version?.commit, isCommit),
    };
  } catch (error) {
    // JSON でない本文は、別のサーバーの答えである。時間切れと、そのほかの失敗は、分からない。
    if (error instanceof SyntaxError) {
      return { kind: "unknown", reason: "not-factory" };
    }
    const timedOut = error instanceof Error && error.name === "TimeoutError";
    return { kind: "unknown", reason: timedOut ? "timeout" : "error" };
  }
}
