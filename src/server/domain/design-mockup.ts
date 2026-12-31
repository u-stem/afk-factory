import {
  LAUNCH_STOP_REASONS,
  REFUTATION_SKIP_REASONS,
} from "@/server/domain/design-refutation";
import { isOneOf } from "@/server/domain/is-one-of";
import { clip, oneLine, type Tally } from "@/server/domain/report-text";
import {
  lesserLimit,
  type RunLeft,
  shortageOf,
  type StageLimit,
} from "@/server/domain/stage-cap";

/** 見本を作らなかった理由の値。実行の金額か時間の残りが足りない。反証を見送る理由と、同じ値を使う。 */
export const MOCKUP_SKIP_REASONS = REFUTATION_SKIP_REASONS;

/**
 * 見本を作れなかった理由の値。
 *
 * `no_mockup` は、決まった形の見本を2回頼んでも得られなかったこと、`unreadable_record` は、保存した記録を読み戻せなかったことである(読み戻すときだけ付ける)。
 */
export const MOCKUP_FAILURE_REASONS = [
  ...LAUNCH_STOP_REASONS,
  "no_mockup",
  "unreadable_record",
] as const;

/**
 * 見本の、金額と時間の上限の既定と、予備と、大きさの上限。設計のセッションの上限(`DESIGN_LIMITS`)とは、別に持つ。
 * 金額と時間の上限は設定で変えられる(`stage-limits.ts`)。予備と大きさは設定にしない。
 *
 * - `capUsd` と `capMs`: 見本を頼み始めてから、書き終えるまでに掛ける。3枚を測った値(0.71〜1.29米ドル、81〜129秒)に、頼み直し1回の分を足しても収まるように決めた
 * - `reserveUsd` と `reserveMs`: 見本の後に、実装を始める分として、実行の残りに取っておく
 * - `html`、`reason`、`assumption`、`openPoint`: 長さ(コードポイントの数)。`assumptions` と `openPoints` は件数
 */
export const MOCKUP_LIMITS = {
  capUsd: 2,
  capMs: 10 * 60_000,
  reserveUsd: 0.5,
  reserveMs: 5 * 60_000,
  html: 40_000,
  reason: 200,
  assumptions: 5,
  assumption: 120,
  openPoints: 3,
  openPoint: 300,
} as const;

/**
 * 見本を頼まない理由を決める。書けた設計の実装を、見本のために失わないためである。
 *
 * 要る額は、効いている上限と既定の小さいほうに、予備を足した額である。上限を上げても、見送りは増えない。
 * 理由が両方に当たるときは、金額を先に返す。
 *
 * @param left 実行の金額と時間の残り。
 * @param limit 見本の、効いている上限。
 * @returns 頼まない理由。頼むなら undefined。
 */
export function mockupSkipReason(
  left: RunLeft,
  limit: StageLimit,
): (typeof MOCKUP_SKIP_REASONS)[number] | undefined {
  return shortageOf(left, [lesserLimit(limit, MOCKUP_LIMITS)], MOCKUP_LIMITS);
}

/** エージェントが答えた見本。形は確かめてあり、長さと中身は、まだ見ていない。 */
export type MockupDraft = {
  /** 見本の HTML。画面がない変更では null。 */
  readonly html: string | null;
  /** 見本を作らない理由。見本があれば null。 */
  readonly reason: string | null;
  readonly assumptions: readonly string[];
  readonly openPoints: readonly string[];
};

/** 見本の答えを受け取らない理由。頼み直す文で伝える。 */
export type MockupRefusal = "shape" | "too_long" | "nothing";

/**
 * エージェントの答えを、見本か、作らない理由として読む。
 *
 * 長すぎる HTML は、切ると崩れるので、受け取らない。仮に決めたこと、決まっていない点、理由は、長さと件数をそろえる。
 *
 * @param draft 形を確かめた答え。形が合わなければ undefined。
 * @returns 見本か、作らない理由。受け取らなければ、その理由。
 */
export function readMockup(draft: MockupDraft | undefined):
  | {
      readonly refusal?: undefined;
      readonly result: Extract<
        MockupResult,
        { outcome: "drawn" | "not_needed" }
      >;
    }
  | { readonly refusal: MockupRefusal } {
  if (draft === undefined) return { refusal: "shape" };
  const tally: Tally = { truncated: false };
  const html = clip(draft.html ?? "", MOCKUP_LIMITS.html, tally);
  if (html === "") {
    const reason = lineOf(draft.reason ?? "", MOCKUP_LIMITS.reason);
    return reason === ""
      ? { refusal: "nothing" }
      : { result: { outcome: "not_needed", reason } };
  }
  if (tally.truncated) return { refusal: "too_long" };
  const { assumptions, assumption, openPoints, openPoint } = MOCKUP_LIMITS;
  return {
    result: {
      outcome: "drawn",
      reason: null,
      html,
      assumptions: linesOf(draft.assumptions, assumption, assumptions),
      openPoints: linesOf(draft.openPoints, openPoint, openPoints),
    },
  };
}

const linesOf = (texts: readonly string[], limit: number, count: number) =>
  texts
    .map((text) => lineOf(text, limit))
    .filter((text) => text !== "")
    .slice(0, count);

const lineOf = (text: string, limit: number) =>
  oneLine(text, limit, { truncated: false });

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
 * 画面のモックアップを作った結果。HTML は含まない。
 *
 * - `drawn`: 作った。`assumptions` は、エージェントが書いた文の並びで、信頼しない
 * - `not_needed`: 画面がない変更なので、作らなかった。`reason` は、エージェントが書いた1行の文で、信頼しない
 * - `failed`: 作れなかった。設計は、見本なしで先へ進む
 * - `skipped`: 残りが足りず、作り始めなかった
 */
export type MockupSummary =
  | ({ readonly outcome: "drawn"; readonly reason: null } & Pick<
      DrawnMockup,
      "assumptions"
    >)
  | { readonly outcome: "not_needed"; readonly reason: string }
  | {
      readonly outcome: "failed";
      readonly reason: (typeof MOCKUP_FAILURE_REASONS)[number];
    }
  | {
      readonly outcome: "skipped";
      readonly reason: (typeof MOCKUP_SKIP_REASONS)[number];
    };

/** エージェントが書いた見本。どれも、信頼しない文である。 */
export type DrawnMockup = {
  /** 1枚で完結する HTML。スクリプトと外への通信を止めた枠の中でだけ描く。 */
  readonly html: string;
  /** 設計に書いていないので、仮に決めて描いたこと。見本のすぐ下に出し、見本と一緒に承認する。 */
  readonly assumptions: readonly string[];
  /** 見本を書いて見つかった、決まっていない点。設計の決まっていない点に続けて、人に見せる。 */
  readonly openPoints: readonly string[];
};

/** 画面のモックアップを作った結果。作ったときは、見本を持つ。 */
export type MockupResult =
  | (Extract<MockupSummary, { outcome: "drawn" }> & DrawnMockup)
  | Exclude<MockupSummary, { outcome: "drawn" }>;

/** 設計に添える、画面のモックアップの記録。最初の見本か、それを直した見本である。 */
export type DesignMockup = {
  readonly runId: string;
  /** 見本の起動が使った金額(米ドル)。 */
  readonly costUsd: number;
  /** 見本の起動に使った時間(ミリ秒)。 */
  readonly activeMs: number;
  readonly createdAt: Date;
} & MockupResult;

/**
 * 見本の内容の指紋を取るための文。人が見るもの(HTML、決まっていない点、仮に決めたこと)のすべてを含む。
 *
 * 仮に決めたことは、あるときだけ足す。欄を足す前に保存した見本の指紋を、変えないためである。
 *
 * @param mockup 作った見本。
 * @returns 同じ内容なら、同じになる文。
 */
export function canonicalMockupText({
  html,
  assumptions,
  openPoints,
}: DrawnMockup): string {
  return JSON.stringify([
    html,
    openPoints,
    ...(assumptions.length === 0 ? [] : [assumptions]),
  ]);
}
