import type { CoordinationAnswer } from "@/server/domain/review-coordination";

/** PR 前のレビューのまとめ役に、答えを書かせるときの、結果の形。 */
export type ReviewCoordinationFormat = {
  readonly jsonSchema: string;
  /** 答えを読む。形が合わなければ undefined。番号と場所は、まだ見ていない(`applyCoordination`)。 */
  parse(value: unknown): CoordinationAnswer | undefined;
};
