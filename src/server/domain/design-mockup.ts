import {
  LAUNCH_STOP_REASONS,
  REFUTATION_SKIP_REASONS,
} from "@/server/domain/design-refutation";
import { isOneOf } from "@/server/domain/is-one-of";

/** 見本を作らなかった理由の値。実行の金額か時間の残りが足りない。反証を見送る理由と、同じ値を使う。 */
const MOCKUP_SKIP_REASONS = REFUTATION_SKIP_REASONS;

/**
 * 見本を作れなかった理由の値。
 *
 * `no_mockup` は、決まった形の見本を2回頼んでも得られなかったこと、`unreadable_record` は、保存した記録を読み戻せなかったことである(読み戻すときだけ付ける)。
 */
const MOCKUP_FAILURE_REASONS = [
  ...LAUNCH_STOP_REASONS,
  "no_mockup",
  "unreadable_record",
] as const;

/** 値が、見本を作らなかった理由かを答える。 */
export function isMockupSkipReason(
  value: string | null,
): value is (typeof MOCKUP_SKIP_REASONS)[number] {
  return isOneOf(MOCKUP_SKIP_REASONS, value);
}

/** 値が、見本を作れなかった理由かを答える。 */
export function isMockupFailureReason(
  value: string | null,
): value is (typeof MOCKUP_FAILURE_REASONS)[number] {
  return isOneOf(MOCKUP_FAILURE_REASONS, value);
}

/**
 * 画面の見本を作った結果。HTML は含まない。
 *
 * - `drawn`: 作った
 * - `not_needed`: 画面がない変更なので、作らなかった。`reason` は、エージェントが書いた1行の文で、信頼しない
 * - `failed`: 作れなかった。設計は、見本なしで先へ進む
 * - `skipped`: 残りが足りず、作り始めなかった
 */
export type MockupSummary =
  | { readonly outcome: "drawn"; readonly reason: null }
  | { readonly outcome: "not_needed"; readonly reason: string }
  | {
      readonly outcome: "failed";
      readonly reason: (typeof MOCKUP_FAILURE_REASONS)[number];
    }
  | {
      readonly outcome: "skipped";
      readonly reason: (typeof MOCKUP_SKIP_REASONS)[number];
    };

/** エージェントが書いた見本。どちらも、信頼しない文である。 */
export type DrawnMockup = {
  /** 1枚で完結する HTML。スクリプトと外への通信を止めた枠の中でだけ描く。 */
  readonly html: string;
  /** 見本を書いて見つかった、決まっていない点。設計の決まっていない点に続けて、人に見せる。 */
  readonly openPoints: readonly string[];
};

/** 画面の見本を作った結果。作ったときは、見本を持つ。 */
export type MockupResult =
  | (Extract<MockupSummary, { outcome: "drawn" }> & DrawnMockup)
  | Exclude<MockupSummary, { outcome: "drawn" }>;

/** 設計に添える、画面の見本の記録。実行ごとに1件である。 */
export type DesignMockup = {
  readonly runId: string;
  /** 見本の起動が使った金額(米ドル)。 */
  readonly costUsd: number;
  /** 見本の起動に使った時間(ミリ秒)。 */
  readonly activeMs: number;
  readonly createdAt: Date;
} & MockupResult;

/**
 * 見本の内容の指紋を取るための文。人が見るもの(HTML と、決まっていない点)のすべてを含む。
 *
 * @param mockup 作った見本。
 * @returns 同じ内容なら、同じになる文。
 */
export function canonicalMockupText({ html, openPoints }: DrawnMockup): string {
  return JSON.stringify([html, openPoints]);
}
