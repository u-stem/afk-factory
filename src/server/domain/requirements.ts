import { oneLine, type Tally } from "@/server/domain/report-text";

/**
 * 要件の、金額と時間の上限。設定にはしない。
 *
 * 意味は、設計の上限(`DESIGN_LIMITS`)と同じで、要件のセッションに掛ける。値は、今は設計と同じである。
 * 実行の残りから予備を引いた分が、上限に足りないときは、その分まで上限を狭める(`documentCap`)。
 */
export const REQUIREMENTS_LIMITS = {
  capUsd: 2,
  capMs: 10 * 60_000,
  reserveUsd: 0.5,
  reserveMs: 5 * 60_000,
} as const;

/**
 * 要件の、欄ごとの長さの上限(コードポイントの数)と、件数の上限。
 *
 * 上限を超えた答えは、切らずに、受け取らない(`readRequirements`)。書き直させる。
 */
export const REQUIREMENTS_FIELD_LIMITS = {
  summary: 300,
  acceptanceCriteria: 20,
  acceptanceCriterion: 300,
  outOfScope: 10,
  outOfScopeItem: 300,
  openQuestions: 10,
  openQuestion: 300,
} as const;

/**
 * 要件。エージェントが、実装の前に、変更が満たすべきことを書いたもの。
 *
 * 何をするかではなく、何が満たされればよいかを書く。進め方と変えるファイルは、設計と実装が決める。
 * 人が読んで承認する前の文でもあるので、エージェントが書いた文である。
 */
export type Requirements = {
  /** 変更が果たすべきことの要約。1行。 */
  readonly summary: string;
  /** 受け入れ条件。1件は、観察できる結果を1文で言い切る。1件以上ある。 */
  readonly acceptanceCriteria: readonly string[];
  /** 今回はしないこと。空でもよい。 */
  readonly outOfScope: readonly string[];
  /** 実装の前に決まっていない点。空でもよい。 */
  readonly openQuestions: readonly string[];
};

/** 上限を超えた欄の名前。 */
export type RequirementsField =
  | "summary"
  | "acceptanceCriterion"
  | "acceptanceCriteria"
  | "outOfScopeItem"
  | "outOfScope"
  | "openQuestion"
  | "openQuestions";

/**
 * 上限を超えた欄。`limit` は、その欄の上限(長さはコードポイント、件数は件)。
 * 並びの1件が長さの上限を超えたときは、`position` に、空でない行の中の何件目か(1から)を書く。
 */
export type ExceededLimit = {
  readonly field: RequirementsField;
  readonly limit: number;
  readonly position?: number;
};

/**
 * エージェントの要件の読み取り結果。
 *
 * 上限を超えた答えは、切って受け取らず、受け取らない(`over_limit`)。切ると、条件の後ろの但し書きや、対象外の1件、決まっていない点の1件が、黙って消えるため。
 * 人は、切られた要件を、書かれたとおりのものと思って承認してしまう。呼ぶ側が、超えた上限を伝えて、短く書き直させる。
 */
export type RequirementsReading =
  | { readonly kind: "read"; readonly requirements: Requirements }
  | { readonly kind: "invalid" }
  | {
      readonly kind: "over_limit";
      readonly exceeded: readonly ExceededLimit[];
    };

// 並びの空でない行を、上限と照らす。長さを超えた行と、件数を超えたことを、`exceeded` に足す。
function checkList(
  items: readonly string[],
  limits: { count: number; max: number },
  fields: { list: RequirementsField; item: RequirementsField },
  exceeded: ExceededLimit[],
): string[] {
  const kept: string[] = [];
  for (const item of items) {
    const tally: Tally = { truncated: false };
    const text = oneLine(item, limits.max, tally);
    if (text === "") continue;
    kept.push(text);
    if (tally.truncated) {
      exceeded.push({
        field: fields.item,
        limit: limits.max,
        position: kept.length,
      });
    }
  }
  if (kept.length > limits.count) {
    exceeded.push({ field: fields.list, limit: limits.count });
  }
  return kept;
}

/**
 * エージェントが埋めた欄を、上限と照らして、要件にする。
 *
 * 上限を超えた欄があれば、要件にしない。超えた欄と上限を返す(`over_limit`)。
 * 要約と、並びの1件は、1行にする。改行と続く空白は、空白1つにする。空の行は落とす。
 * 要約が空か、受け入れ条件が1件も残らなければ、要件にならない(`invalid`)。形が合わない答えと同じに扱い、呼ぶ側が頼み直す。
 *
 * @param draft 形(文字列と並び)を確かめた、エージェントの欄。長さと件数はまだ見ていない。
 * @returns 要件か、読めなかった理由。
 */
export function readRequirements(draft: Requirements): RequirementsReading {
  const limits = REQUIREMENTS_FIELD_LIMITS;
  const exceeded: ExceededLimit[] = [];
  const summaryTally: Tally = { truncated: false };
  const summary = oneLine(draft.summary, limits.summary, summaryTally);
  if (summaryTally.truncated) {
    exceeded.push({ field: "summary", limit: limits.summary });
  }
  const acceptanceCriteria = checkList(
    draft.acceptanceCriteria,
    { count: limits.acceptanceCriteria, max: limits.acceptanceCriterion },
    { list: "acceptanceCriteria", item: "acceptanceCriterion" },
    exceeded,
  );
  const outOfScope = checkList(
    draft.outOfScope,
    { count: limits.outOfScope, max: limits.outOfScopeItem },
    { list: "outOfScope", item: "outOfScopeItem" },
    exceeded,
  );
  const openQuestions = checkList(
    draft.openQuestions,
    { count: limits.openQuestions, max: limits.openQuestion },
    { list: "openQuestions", item: "openQuestion" },
    exceeded,
  );
  if (exceeded.length > 0) return { kind: "over_limit", exceeded };
  if (summary === "" || acceptanceCriteria.length === 0) {
    return { kind: "invalid" };
  }
  return {
    kind: "read",
    requirements: { summary, acceptanceCriteria, outOfScope, openQuestions },
  };
}

/**
 * 要件を、同じ要件なら同じ文字列になる形にする。内容の指紋(digest)を取る前の文字列である。
 *
 * 欄の順を固定した JSON にする。欄を足したときは、ここに足す。足さないと、その欄の違いが指紋に表れない。
 *
 * @param requirements 要件。
 */
export function canonicalRequirementsText(requirements: Requirements): string {
  return JSON.stringify([
    requirements.summary,
    requirements.acceptanceCriteria,
    requirements.outOfScope,
    requirements.openQuestions,
  ]);
}

/** 実行ごとに記録した要件。要件のセッションが使った金額と時間と、内容の指紋を持つ。 */
export type RunRequirements = Requirements & {
  readonly runId: string;
  /**
   * 要件の内容の指紋。要件の文字列(`canonicalRequirementsText`)の SHA-256 を、16進で書いた64文字。
   * 人の承認を、承認した内容に結ぶための値である。同じ要件なら同じ値になり、1文字でも変われば別の値になる。
   */
  readonly digest: string;
  /** 要件のセッションが使った金額(米ドル)。役割の合計である。 */
  readonly costUsd: number;
  /** 要件のセッションの起動に使った時間(ミリ秒)。役割の合計である。 */
  readonly activeMs: number;
  readonly createdAt: Date;
  /** 人が「この要件で進める」を押した時刻。承認していなければ null。 */
  readonly approvedAt: Date | null;
  /** 人が承認したときに見ていた要件の指紋。承認していなければ null。承認は1回だけ書き、書き換えない。 */
  readonly approvedDigest: string | null;
};

/** 記録する要件。指紋は、保存先が付ける。承認は、記録した後に、人が書く。 */
export type NewRunRequirements = Omit<
  RunRequirements,
  "digest" | "approvedAt" | "approvedDigest"
>;
