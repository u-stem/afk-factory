import { PRE_PR_REVIEW_LIMITS } from "@/server/domain/pre-pr-review";

/**
 * 見ていない画面を、リポジトリの手順で見られるか。
 *
 * - `can_look`: 見られる。まだ見ていないか、見た後に見た目が変わった
 * - `cannot_look`: 見られない。見本にない状態や、ブラウザがない環境である
 */
export const SCREEN_LOOK_STATES = ["can_look", "cannot_look"] as const;

/** 最後のコードで見ていない画面。文は、エージェントが書いた、信頼しない文である。 */
export type UnseenScreen = {
  /** 画面と、幅、配色、状態。 */
  readonly screen: string;
  readonly state: (typeof SCREEN_LOOK_STATES)[number];
  /** 見ていない理由。 */
  readonly reason: string;
};

/**
 * 見ていない画面を見させる段の上限。設定にはしない。
 *
 * - `rounds`: 見させる起動の回数。1回目で崩れを直すと、ほかの画面が古くなるので、もう1回だけ見させる
 * - `capUsd` と `capMs`: 実装の後の段の全体に掛ける金額(米ドル)と時間
 * - `leastUsd` と `leastMs`: 残りがこれと予備に足りなければ、始めない
 * - `screens`: 1回に挙げさせる画面の数
 * - `textLength`: 画面と理由の、それぞれの長さ(文字数)
 */
export const SCREEN_LOOK_LIMITS = {
  rounds: 2,
  capUsd: 3,
  capMs: 15 * 60_000,
  leastUsd: 1,
  leastMs: 5 * 60_000,
  screens: 20,
  textLength: 200,
} as const;

/**
 * 実装の後の段が、実行の残りに取っておく分。画面の確かめのために、レビューを見送らせない。
 *
 * PR 前のレビューと PR の文を書かせる分に、その間に入る、検証とその直し1回の分(1米ドルと10分)を足す。
 */
export const SCREEN_LOOK_RESERVE = {
  reserveUsd:
    PRE_PR_REVIEW_LIMITS.leastUsd + PRE_PR_REVIEW_LIMITS.reserveUsd + 1,
  reserveMs:
    PRE_PR_REVIEW_LIMITS.capMs + PRE_PR_REVIEW_LIMITS.reserveMs + 10 * 60_000,
} as const;

/** PR 前のレビューの指摘を直す段の中で、その段の残りに取っておく分。直した後の検証と、その直し1回の分である。 */
export const SCREEN_LOOK_IN_FIX_RESERVE = {
  reserveUsd: 1,
  reserveMs: 3 * 60_000,
} as const;
