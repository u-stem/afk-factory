import type {
  AgentApiCall,
  AgentErrorType,
} from "@/server/domain/agent-telemetry";
import { callTotalsOf } from "@/server/domain/run-cost";

/** 同じ種類と状態コードの失敗の、回数。 */
type LaunchCallFailure = {
  readonly errorType: AgentErrorType | null;
  readonly statusCode: number | null;
  readonly count: number;
};

/** 起動が呼んだモデルと、実際に使われた effort の組。 */
type LaunchCallModel = {
  /** モデルの名前。 */
  readonly model: string;
  /** 実際に使われた effort。知らされなかったときは null。 */
  readonly effort: string | null;
};

/**
 * 1回の起動の、モデルの呼び出しの内訳。作業ログの起動の見出しと終わりが読む。
 *
 * 読むための内訳で、実行の費用と予算と判断の元ではない。数は、送り手が書いたもので、欠けることも、偽ることもある。
 */
export type LaunchCallSummary = {
  /** 依頼の記録(`request`)の数。 */
  readonly requests: number;
  /** 呼んだモデルと effort の組。費用の高い順(`callTotalsOf`)。サブエージェントの分も含む。モデルを知らされなかった呼び出しは含めない。 */
  readonly models: readonly LaunchCallModel[];
  /** 失敗の記録の、種類と状態コードごとの回数。回数の多い順、同じ回数なら種類の名前の順、同じ名前なら状態コードの順。 */
  readonly failures: readonly LaunchCallFailure[];
  /** 依頼の費用の合計(100万分の1米ドル)。サブエージェントの分を含む。費用を持つ依頼がなければ null。 */
  readonly costUsdMicros: number | null;
  /** 主のセッションの依頼のうち、窓に対する文脈の大きさ(入力、キャッシュの読み、キャッシュの書きの合計)の割合がいちばん高い依頼の、文脈の大きさ。分からなければ null。 */
  readonly peakContextTokens: number | null;
  /** 最大の依頼が持っていた、文脈の窓の大きさ。`peakContextTokens` が null のときは null。 */
  readonly contextWindowSize: number | null;
};

// 失敗の並び。回数の多い順、種類の名前の順(種類がないものは後ろ)、状態コードの順(状態コードがないものは後ろ)。
function compareFailures(a: LaunchCallFailure, b: LaunchCallFailure): number {
  if (a.count !== b.count) return b.count - a.count;
  if (a.errorType !== b.errorType) {
    if (a.errorType === null) return 1;
    if (b.errorType === null) return -1;
    return a.errorType < b.errorType ? -1 : 1;
  }
  // 種類と状態コードの組は、重ならない。状態コードがないものは、後ろに置く。
  return (
    (a.statusCode ?? Number.MAX_SAFE_INTEGER) -
    (b.statusCode ?? Number.MAX_SAFE_INTEGER)
  );
}

// 1つの依頼の、文脈の大きさ。窓が分からないか、トークンが1つも分からない依頼は、決められない。
function contextOf(
  call: AgentApiCall,
): { readonly tokens: number; readonly window: number } | null {
  const { contextWindowSize: window } = call;
  if (window === null || window <= 0) return null;
  const parts = [
    call.inputTokens,
    call.cacheReadTokens,
    call.cacheCreationTokens,
  ].filter((part) => part !== null);
  if (parts.length === 0) return null;
  const tokens = parts.reduce((sum, part) => sum + part, 0);
  return Number.isSafeInteger(tokens) ? { tokens, window } : null;
}

// 窓に対する割合が高い方を、山とする。割合が同じなら、トークンの多い方。それも同じなら、先の方を残す。
// 窓の小さい主のセッションが 85% に達しても、窓の大きい別の依頼の、多いだけのトークンに隠さないため。
function isHigher(
  next: { readonly tokens: number; readonly window: number },
  peak: { readonly tokens: number; readonly window: number },
): boolean {
  const nextRatio = next.tokens / next.window;
  const peakRatio = peak.tokens / peak.window;
  return (
    nextRatio > peakRatio ||
    (nextRatio === peakRatio && next.tokens > peak.tokens)
  );
}

/**
 * 1回の起動の、モデルを呼んだ記録を、内訳にまとめる。
 *
 * 費用は、サブエージェントの依頼も足す。文脈の大きさは、主のセッションの依頼だけで決める。サブエージェントの文脈は、別の窓だから。
 * 文脈の山は、窓に対する割合がいちばん高い依頼である。割合が同じなら、トークンの多い方である。
 * 足した数が安全な整数を超えたら、その欄は null にする。
 *
 * @param calls 1つの起動の記録。
 * @returns 内訳。記録がなければ null。
 */
export function summarizeLaunchCalls(
  calls: readonly AgentApiCall[],
): LaunchCallSummary | null {
  if (calls.length === 0) return null;
  let requests = 0;
  let cost: number | null = null;
  let peak: { readonly tokens: number; readonly window: number } | null = null;
  const failures = new Map<string, LaunchCallFailure>();
  for (const call of calls) {
    if (call.kind === "error") {
      const key = `${call.errorType ?? ""}:${call.statusCode ?? ""}`;
      const found = failures.get(key);
      failures.set(key, {
        errorType: call.errorType,
        statusCode: call.statusCode,
        count: (found?.count ?? 0) + 1,
      });
      continue;
    }
    requests += 1;
    if (call.costUsdMicros !== null) {
      cost = (cost ?? 0) + call.costUsdMicros;
    }
    if (call.agentId !== null) continue;
    const context = contextOf(call);
    if (context !== null && (peak === null || isHigher(context, peak))) {
      peak = context;
    }
  }
  return {
    requests,
    models: callTotalsOf(calls).flatMap(({ model, effort }) =>
      model === null ? [] : [{ model, effort }],
    ),
    failures: [...failures.values()].sort(compareFailures),
    costUsdMicros: cost !== null && Number.isSafeInteger(cost) ? cost : null,
    peakContextTokens: peak?.tokens ?? null,
    contextWindowSize: peak?.window ?? null,
  };
}
