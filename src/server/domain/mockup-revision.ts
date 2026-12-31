import {
  type DrawnMockup,
  MOCKUP_FAILURE_REASONS,
  type MOCKUP_SKIP_REASONS,
} from "@/server/domain/design-mockup";
import { isOneOf } from "@/server/domain/is-one-of";
import { FAILURE_KINDS } from "@/server/domain/run";

/**
 * 見本を直せなかった理由の値。見本を作れなかった理由と、実行の失敗の種類を合わせる。
 *
 * 直しは、止まった実行を再開して流すので、見本を書かせる前の準備でも失敗しうるためである。
 */
const MOCKUP_REVISION_FAILURE_REASONS = [
  ...MOCKUP_FAILURE_REASONS,
  ...FAILURE_KINDS,
] as const;

/**
 * 見本の直しを終えた結果。HTML は含まない。
 *
 * - `drawn`: 直した
 * - `declined`: 注文が設計の文と食い違うので、直さなかった。`reason` は、エージェントが書いた文で、信頼しない
 * - `failed`: 直せなかった
 * - `skipped`: 残りが足りず、直し始めなかった
 */
type MockupRevisionSummary =
  | { readonly outcome: "drawn"; readonly reason: null }
  | { readonly outcome: "declined"; readonly reason: string }
  | {
      readonly outcome: "failed";
      readonly reason: (typeof MOCKUP_REVISION_FAILURE_REASONS)[number];
    }
  | {
      readonly outcome: "skipped";
      readonly reason: (typeof MOCKUP_SKIP_REASONS)[number];
    };

/** 見本の直しを終えた結果。直したときは、見本を持つ。 */
export type MockupRevisionResult =
  | (Extract<MockupRevisionSummary, { outcome: "drawn" }> & DrawnMockup)
  | Exclude<MockupRevisionSummary, { outcome: "drawn" }>;

/** 頼まれた見本の直し。 */
export type MockupRevisionRequest = {
  readonly runId: string;
  /** 人が添えた注文。 */
  readonly note: string;
  /** 注文が指す場所。頼んだときの今の見本の、要素の番号である。 */
  readonly places: readonly number[];
  readonly requestedAt: Date;
};

/** 終えた見本の直しに書くこと。 */
export type FinishedMockupRevision = {
  readonly runId: string;
  readonly number: number;
  /** 直しの起動が使った金額(米ドル)。 */
  readonly costUsd: number;
  /** 直しの起動に使った時間(ミリ秒)。 */
  readonly activeMs: number;
  readonly finishedAt: Date;
} & MockupRevisionResult;

/** 見本の直しの記録。HTML は含まない。 */
export type MockupRevision = Omit<MockupRevisionRequest, "places"> & {
  /** 実行の中の番号。1から始まる。 */
  readonly number: number;
  /** 注文が指す場所。読み戻せなければ null で、場所を指さない注文(空の並び)とは分ける。 */
  readonly places: readonly number[] | null;
  /** 終えた結果。まだ終えていなければ null。 */
  readonly result: MockupRevisionSummary | null;
  /** 使った金額(米ドル)と時間(ミリ秒)。まだ終えていなければ 0。 */
  readonly costUsd: number;
  readonly activeMs: number;
  readonly finishedAt: Date | null;
};

/** 値が、見本を直せなかった理由かを答える。 */
export function isMockupRevisionFailureReason(
  value: string | null,
): value is (typeof MOCKUP_REVISION_FAILURE_REASONS)[number] {
  return isOneOf(MOCKUP_REVISION_FAILURE_REASONS, value);
}
