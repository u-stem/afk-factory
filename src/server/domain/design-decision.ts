import {
  type ExceededField,
  oneLine,
  type Tally,
} from "@/server/domain/report-text";

/** 承認した後に人がすることの、時期。PR のマージを境にする。 */
export const TURN_TIMINGS = ["before_merge", "after_merge"] as const;

/** 承認した後に、人がすること。 */
export type PersonStep = {
  readonly at: (typeof TURN_TIMINGS)[number];
  readonly text: string;
};

/** 比べて採らなかった案と、その理由。 */
export type RejectedOption = {
  readonly option: string;
  readonly reason: string;
};

/**
 * 設計のうち、人が承認するかの判断に使うこと。どれも、なければ空である。文は、エージェントが書いた、信頼しない文である。
 *
 * 要点をまとめるエージェントは、設計に書いてあることしか書けない。設計のエージェントに、欄として答えさせ、書き忘れを防ぐ。
 */
export type DesignDecision = {
  /** 変更を取り込んだ時点で起きて、後で取り消しても、元に戻らないこと。 */
  readonly irreversible: readonly string[];
  /** PR のマージのほかに、人が必ずすること。 */
  readonly personSteps: readonly PersonStep[];
  /** 期待されそうなのに、この設計がしないこと。 */
  readonly notDoing: readonly string[];
  readonly alternatives: readonly RejectedOption[];
};

type DecisionField = keyof DesignDecision;

/** 欄ごとの件数の上限と、1つの文の長さ(コードポイントの数)の上限。超えた答えは、受け取らずに、書き直させる。 */
export const DESIGN_DECISION_LIMITS = {
  irreversible: 3,
  personSteps: 4,
  notDoing: 6,
  alternatives: 4,
  text: 200,
} as const satisfies Record<DecisionField | "text", number>;

const filled = (text: string) => text !== "";

/**
 * エージェントの答えを、上限と照らして、そろえる。文は1行にし、空の項目は落とす。上限を超えた文は切らずに残し、超えたことを返す。
 *
 * @param draft エージェントの答え。
 * @returns そろえた答えと、超えた欄。長さを超えた文は、何件目か(`position`)を持つ。件数を超えた欄は持たない。
 */
export function readDecision(draft: DesignDecision): {
  readonly decision: DesignDecision;
  readonly exceeded: readonly ExceededField<DecisionField>[];
} {
  const limits = DESIGN_DECISION_LIMITS;
  const exceeded: ExceededField<DecisionField>[] = [];
  const lineIn = (field: DecisionField) => (text: string, index: number) => {
    const tally: Tally = { truncated: false };
    const line = oneLine(text, limits.text, tally);
    const position = index + 1;
    // 案と理由の両方が超えても、直す所は同じ1件なので、1回だけ挙げる。
    const named = exceeded.some(
      (one) => one.field === field && one.position === position,
    );
    if (tally.truncated && !named) {
      exceeded.push({ field, limit: limits.text, position });
    }
    return line;
  };
  const counted = <T>(field: DecisionField, items: readonly T[]) => {
    if (items.length > limits[field]) {
      exceeded.push({ field, limit: limits[field] });
    }
    return items;
  };
  const stepLine = lineIn("personSteps");
  const optionLine = lineIn("alternatives");
  const decision = {
    irreversible: counted(
      "irreversible",
      draft.irreversible.map(lineIn("irreversible")).filter(filled),
    ),
    personSteps: counted(
      "personSteps",
      draft.personSteps
        .map(({ at, text }, index) => ({ at, text: stepLine(text, index) }))
        .filter(({ text }) => filled(text)),
    ),
    notDoing: counted(
      "notDoing",
      draft.notDoing.map(lineIn("notDoing")).filter(filled),
    ),
    alternatives: counted(
      "alternatives",
      draft.alternatives
        .map(({ option, reason }, index) => ({
          option: optionLine(option, index),
          reason: optionLine(reason, index),
        }))
        .filter(({ option, reason }) => filled(option) && filled(reason)),
    ),
  };
  return { decision, exceeded };
}

const TIMING_WORDS = {
  before_merge: "マージの前",
  after_merge: "マージの後",
} as const satisfies Record<PersonStep["at"], string>;

/**
 * 承認の判断に使うことを、欄ごとに見出しを付けて、1つの文にまとめる。頼みの文が使う。
 *
 * @param decision 設計の、承認の判断に使うこと。
 * @returns 見出しを付けた文。どの欄も空なら、空。
 */
export function decisionText({
  irreversible,
  personSteps,
  notDoing,
  alternatives,
}: DesignDecision): string {
  return [
    ["取り返しがつかないこと", irreversible] as const,
    [
      "承認した後に、人がすること",
      personSteps.map(({ at, text }) => `${TIMING_WORDS[at]}: ${text}`),
    ] as const,
    ["やらないこと", notDoing] as const,
    [
      "採らなかった案",
      alternatives.map(({ option, reason }) => `${option}: ${reason}`),
    ] as const,
  ]
    .filter(([, items]) => items.length > 0)
    .map(
      ([title, items]) =>
        `# ${title}\n\n${items.map((item) => `- ${item}`).join("\n")}`,
    )
    .join("\n\n");
}
