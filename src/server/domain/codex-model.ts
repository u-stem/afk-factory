import { isOneOf } from "@/server/domain/is-one-of";

/**
 * Codex で動かせるモデルの一覧。
 *
 * 足すときは、価格(`PRICES`)も足す。型がそれを求める。
 */
export const CODEX_MODELS = [
  "gpt-6.3-astra",
  "gpt-6.2-sol",
  "gpt-6-luna",
] as const;

/** `codex --model` に渡す名前。 */
export type CodexModel = (typeof CODEX_MODELS)[number];

/**
 * 値が `CodexModel` かを答える。
 *
 * @param value 確かめる値。
 */
export function isCodexModel(value: unknown): value is CodexModel {
  return isOneOf(CODEX_MODELS, value);
}

/** 100万トークンあたりの米ドル。 */
type Price = {
  readonly input: number;
  readonly cachedInput: number;
  readonly cacheWrite: number;
  readonly output: number;
};

// OpenAI の API の標準の価格(https://developers.openai.com/api/docs/pricing)。2027-01-02 に確かめた。
// 入力が272,000トークンを超えた呼び出しは、もっと高い。起動の結果が持つのは合計だけで、呼び出しごとの長さが分からないので、その分は数えない。
const PRICES: Readonly<Record<CodexModel, Price>> = {
  "gpt-6.3-astra": { input: 8, cachedInput: 0.4, cacheWrite: 10, output: 40 },
  "gpt-6.2-sol": { input: 2, cachedInput: 0.1, cacheWrite: 2.5, output: 10 },
  "gpt-6-luna": {
    input: 0.1,
    cachedInput: 0.01,
    cacheWrite: 0.125,
    output: 0.5,
  },
};

const MILLION = 1_000_000;

/** Codex が知らせる、使ったトークン数。 */
type CodexUsage = {
  /** 入力の合計。キャッシュから読んだ分と、キャッシュに書いた分を含む。 */
  readonly inputTokens: number;
  readonly cachedInputTokens: number;
  readonly cacheWriteInputTokens: number;
  /** 出力の合計。考えた分を含む。 */
  readonly outputTokens: number;
};

/**
 * 使ったトークン数を、API の価格で米ドルに換算する。
 *
 * ChatGPT の契約で動かしたときは、実際の請求ではなく、使った量の目安である。
 *
 * @param model 動かしたモデル。
 * @param usage 使ったトークン数。
 * @returns 米ドル。
 */
export function codexCostUsd(model: CodexModel, usage: CodexUsage): number {
  const price = PRICES[model];
  const { inputTokens, cachedInputTokens, cacheWriteInputTokens } = usage;
  const fresh = Math.max(
    0,
    inputTokens - cachedInputTokens - cacheWriteInputTokens,
  );
  return (
    (fresh * price.input +
      cachedInputTokens * price.cachedInput +
      cacheWriteInputTokens * price.cacheWrite +
      usage.outputTokens * price.output) /
    MILLION
  );
}

// codex は、残りを知らせるしきい値を求め、しきい値は 1 以上で、上限より小さくなければならない。
const LEAST_LIMIT_TOKENS = 2;

/**
 * 米ドルの予算を、Codex に渡すトークン数の上限に直す。
 *
 * 単位は、キャッシュを使わない入力の1トークンである。
 * Codex は、キャッシュから読んだ分を上限に数えない(0.180.0 で確かめた)。キャッシュに書いた分の割り増しも、渡せない。その分だけ、実際の金額は予算を超えうる。
 *
 * @param model 動かすモデル。
 * @param budgetUsd この起動で使ってよい金額。
 * @returns `limitTokens` は上限。`outputWeight` は、出力の1トークンを、入力の何トークンに数えるか。
 */
export function codexBudget(
  model: CodexModel,
  budgetUsd: number,
): { readonly limitTokens: number; readonly outputWeight: number } {
  const { input, output } = PRICES[model];
  return {
    limitTokens: Math.max(
      LEAST_LIMIT_TOKENS,
      Math.floor((budgetUsd / input) * MILLION),
    ),
    outputWeight: output / input,
  };
}
