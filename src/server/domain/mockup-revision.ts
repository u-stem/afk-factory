import type { DecisionEntry } from "@/server/domain/decision-entry";
import {
  type DrawnMockup,
  MOCKUP_FAILURE_REASONS,
  type MOCKUP_SKIP_REASONS,
} from "@/server/domain/design-mockup";
import { isOneOf } from "@/server/domain/is-one-of";
import { clip, oneLine } from "@/server/domain/report-text";
import { FAILURE_KINDS } from "@/server/domain/run";

/**
 * 見本を直せなかった理由の値。見本を作れなかった理由と、実行の失敗の種類を合わせる。
 *
 * 直しは、止まった実行を再開して流すので、見本を書かせる前の準備でも失敗しうるためである。
 * `no_current_mockup` は、今の見本を読み戻せないか、エージェントに読ませるファイルに書けず、直しを頼まなかったことである。
 */
const MOCKUP_REVISION_FAILURE_REASONS = [
  ...MOCKUP_FAILURE_REASONS,
  ...FAILURE_KINDS,
  "no_current_mockup",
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

/**
 * 見本の直しの上限。
 *
 * - `limit`: 1つの設計で、人が直しを頼める回数の既定。設定で変えられる(`count-limits.ts`)
 * - `places`: 1つの注文が指せる場所の数
 * - `placeText`: 場所の文と見出しの、それぞれの長さ(コードポイントの数)
 * - `placeHtml`: 場所の断片の長さ(コードポイントの数)
 *
 * 注文の長さの上限は、文書のやり直しと同じである(`validateRedoNote`)。
 */
export const MOCKUP_REDO_LIMITS = {
  limit: 2,
  places: 5,
  placeText: 120,
  placeHtml: 300,
} as const;

/** 注文が指す場所。人が見本を見て選んだ要素で、中の文はエージェントが書いた見本から来るので、信頼しない。 */
export type MockupPlace = {
  /** 画面が見本に振った番号。1から始まる。 */
  readonly number: number;
  /** 人が選ぶときに見た、要素の文。 */
  readonly label: string;
  /** 要素の直前の見出し。なければ null。 */
  readonly heading: string | null;
  /** 要素の名前。 */
  readonly tag: string;
  /** 見本の中で、同じ名前の要素の何番目か。1から始まる。 */
  readonly nth: number;
  /** 要素の HTML の断片。 */
  readonly html: string;
};

/**
 * 注文が指す場所の文から、制御文字と見えない書式の文字を除き、文と見出しを1行にする。
 *
 * 場所の文は、エージェントが書いた見本から来て、頼みの文と、画面と端末に出るためである。見出しに何も残らなければ、見出しなしにする。
 *
 * @param place 画面が送った場所。長さは確かめてある。
 */
export function tidyMockupPlace(place: MockupPlace): MockupPlace {
  const { placeText, placeHtml } = MOCKUP_REDO_LIMITS;
  const tally = { truncated: false };
  const heading = oneLine(place.heading ?? "", placeText, tally);
  return {
    ...place,
    label: oneLine(place.label, placeText, tally),
    heading: heading === "" ? null : heading,
    html: clip(place.html, placeHtml, tally),
  };
}

/** 頼まれた見本の直し。 */
export type MockupRevisionRequest = {
  readonly runId: string;
  /** 添えた注文。 */
  readonly note: string;
  /** 注文を送った入口。入口を残す前の直しは null。 */
  readonly entry: DecisionEntry | null;
  /** 注文が指す場所。頼んだときの今の見本の要素である。場所を指さない注文では空。 */
  readonly places: readonly MockupPlace[];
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
  readonly places: readonly MockupPlace[] | null;
  /** 終えた結果。まだ終えていなければ null。 */
  readonly result: MockupRevisionSummary | null;
  /** 使った金額(米ドル)と時間(ミリ秒)。まだ終えていなければ、いままでに使った分。始めていなければ 0。 */
  readonly costUsd: number;
  readonly activeMs: number;
  readonly finishedAt: Date | null;
};

/**
 * まだ終えていない直しを返す。実行ごとに1件までである。
 *
 * @param revisions 1つの実行の直し。
 * @returns 終えていない直し。なければ undefined。
 */
export function openRevisionOf(
  revisions: readonly MockupRevision[],
): MockupRevision | undefined {
  return revisions.find(({ result }) => result === null);
}

/**
 * 見本の直しを、もう1回頼めるかを、これまでの直しから答える。
 *
 * 始めなかった直し(`skipped`)は、費用がかからないので数えない。直せなかった直しは、費用がかかるので数える。
 *
 * @param revisions 1つの実行の直し。
 * @param limit 頼める回数の上限(設定の `mockupRedoLimit`)。
 * @returns 終えていない直しがなく、上限に達していなければ true。
 */
export function mayReviseMockup(
  revisions: readonly MockupRevision[],
  limit: number,
): boolean {
  return (
    openRevisionOf(revisions) === undefined &&
    revisions.filter(({ result }) => result?.outcome !== "skipped").length <
      limit
  );
}

/** 値が、見本を直せなかった理由かを答える。 */
export function isMockupRevisionFailureReason(
  value: string | null,
): value is (typeof MOCKUP_REVISION_FAILURE_REASONS)[number] {
  return isOneOf(MOCKUP_REVISION_FAILURE_REASONS, value);
}
