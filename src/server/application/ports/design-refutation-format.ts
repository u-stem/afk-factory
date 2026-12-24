import type {
  ObjectionAnswer,
  ObjectionDraft,
} from "@/server/domain/design-refutation";

/** 反論への答えの、形だけを確かめたもの。番号と件数は、まだ見ていない。 */
export type RefutationAnswers = {
  readonly answers: readonly (ObjectionAnswer & {
    /** 答える反論の番号。1から数える。 */
    readonly number: number;
  })[];
  /** 書き直した設計。中身は検証していない(`DesignFormat.parse` で読む)。1つも直さなかったときは null。 */
  readonly design: unknown;
};

/** エージェントに、設計への反論と、その答えを書かせるときの、結果の形。 */
export type DesignRefutationFormat = {
  /** 反証役の答えの形。読めなければ undefined。 */
  readonly objections: {
    readonly jsonSchema: string;
    parse(value: unknown): readonly ObjectionDraft[] | undefined;
  };
  /** 設計のエージェントの答えの形。読めなければ undefined。 */
  readonly answers: {
    readonly jsonSchema: string;
    parse(value: unknown): RefutationAnswers | undefined;
  };
};
