import type { Design } from "@/server/domain/design";
import { DESIGN_SECTION_KINDS } from "@/server/domain/design-sections";
import { isOneOf } from "@/server/domain/is-one-of";
import type { FindingLabel } from "@/server/domain/pull-request-review";
import { clip, oneLine, type Tally } from "@/server/domain/report-text";
import {
  lesserLimit,
  LIMIT_STOP_REASONS,
  type RunLeft,
  SHORT_REASONS,
  shortageOf,
  type StageLimit,
} from "@/server/domain/stage-cap";

/**
 * 反論の印。強い順に並べる。見分け方は、レビューの指摘の印と同じである。
 *
 * 質問(`q`)は使わない。往復が1回なので、答えを返しても、続きがないためである。
 */
export const OBJECTION_LABELS = [
  "must",
  "nits",
  "imo",
] as const satisfies readonly FindingLabel[];

type ObjectionLabel = (typeof OBJECTION_LABELS)[number];

/**
 * 反論が、設計のどこへのものか。方針、影響の範囲、分ける案か、節の種類である。
 *
 * 観点ごとに反論を数えるために持つ。後から埋められないので、書かせて残す。
 */
export const OBJECTION_SUBJECTS = [
  "approach",
  "impact",
  "split",
  ...DESIGN_SECTION_KINDS,
] as const;

type ObjectionSubject = (typeof OBJECTION_SUBJECTS)[number];

/**
 * 反論の証拠。1件が、コードの場所か、要件の番号を指す。
 *
 * - `code`: 着手のコミットにあるファイルと行。ファイル全体を指すときは、行が null である
 * - `criterion`: 要件の受け入れ条件の番号。1から数える
 * - `constraint`: 要件の守る条件の番号。1から数える
 */
export type ObjectionEvidence =
  | {
      readonly kind: "code";
      readonly path: string;
      readonly line: number | null;
    }
  | { readonly kind: "criterion" | "constraint"; readonly number: number };

/** 設計への反論。文は、別のエージェントが、リポジトリを読んで書いた、信頼しない文である。 */
export type Objection = {
  readonly label: ObjectionLabel;
  readonly about: ObjectionSubject;
  /** 1行の見出し。 */
  readonly title: string;
  /** どの入力や順番で、どこを通り、何が壊れるか。Markdown を使ってよい。 */
  readonly body: string;
  /** 1件以上ある。場所と番号が本当にあることは、確かめてある(`checkObjections`)。反論を支えるかは、確かめていない。 */
  readonly evidence: readonly ObjectionEvidence[];
};

/** 反論への答えの値。直した(`fixed`)か、直さない(`declined`)。 */
export const OBJECTION_ANSWERS = ["fixed", "declined"] as const;

/** 設計のエージェントが書いた、反論1件への答え。 */
export type ObjectionAnswer = {
  readonly status: (typeof OBJECTION_ANSWERS)[number];
  /** 何を直したか、なぜ直さないか。信頼しない文である。 */
  readonly reason: string;
};

/** 反論と、その答え。答えを得られなかった反論は null。 */
export type DecidedObjection = Objection & {
  readonly answer: ObjectionAnswer | null;
};

/**
 * 反論を除いた理由の値。
 *
 * - `no_evidence`: 見出しか本文か証拠がない
 * - `evidence_not_found`: 証拠の場所も番号も、着手のコミットと要件に、1つもない
 * - `over_count`: 件数の上限を超えた。印の弱いものから除く
 */
export const OBJECTION_DROP_REASONS = [
  "no_evidence",
  "evidence_not_found",
  "over_count",
] as const;

type ObjectionDropReason = (typeof OBJECTION_DROP_REASONS)[number];

/** 除いた反論。MUST が黙って消えないよう、印と見出しと理由を残す。止める条件には入れない。 */
export type DroppedObjection = Pick<Objection, "label" | "title"> & {
  readonly reason: ObjectionDropReason;
};

/** 反論と、その答えの、長さの上限(コードポイントの数)と、件数の上限。超えた文は切る。 */
export const OBJECTION_LIMITS = {
  objections: 8,
  title: 200,
  body: 1000,
  evidence: 5,
  path: 300,
  reason: 400,
} as const;

/**
 * 反証と、反論への答えの、金額と時間の上限の既定と、予備。設計のセッションの上限(`DESIGN_LIMITS`)とは、別に持つ。
 * 上限は設定で変えられる(`stage-limits.ts`)。予備は設定にしない。
 *
 * - `capUsd` と `capMs`: 反証役のセッションの合計に掛ける。同じ読むだけの、PR 前のレビューの読み手1人と同じにする
 * - `leastUsd`: 反証を始めるのに要る額。上限と同じ額にすると、浅い effort でも読める残りで、反証を見送るため
 * - `answerUsd` と `answerMs`: 設計のエージェントが、反論を読んで答え、設計を書き直す分に掛ける
 * - `reserveUsd` と `reserveMs`: 反証の後に、実装を始める分として、実行の残りに取っておく
 */
export const DESIGN_REFUTATION_LIMITS = {
  capUsd: 4,
  leastUsd: 2,
  capMs: 10 * 60_000,
  answerUsd: 1,
  answerMs: 5 * 60_000,
  reserveUsd: 0.5,
  reserveMs: 5 * 60_000,
} as const;

/**
 * 反証を始めるのに要る金額と時間。答えの分と、後の予備は含まない。
 *
 * 効いている上限が、始めるのに要る額より小さければ、その上限である。上限を上げても、増えない。
 *
 * @param limit 反証の、効いている上限。
 */
export function refutationNeed(limit: StageLimit): StageLimit {
  const { leastUsd, capMs } = DESIGN_REFUTATION_LIMITS;
  return lesserLimit(limit, { capUsd: leastUsd, capMs });
}

/** 反論への答えの、上限の既定。 */
export const REFUTATION_ANSWER_LIMIT: StageLimit = {
  capUsd: DESIGN_REFUTATION_LIMITS.answerUsd,
  capMs: DESIGN_REFUTATION_LIMITS.answerMs,
};

/** 反証をしなかった理由の値。実行の金額か時間の残りが、反証と答えの上限と予備の合計に足りない。 */
export const REFUTATION_SKIP_REASONS = SHORT_REASONS;

export type RefutationSkipReason = (typeof REFUTATION_SKIP_REASONS)[number];

/** 起動を終えられなかった理由の値。反証役の起動と、答えの起動と、画面のモックアップの起動が、同じ値を使う。 */
export const LAUNCH_STOP_REASONS = [
  ...LIMIT_STOP_REASONS,
  "agent_error",
] as const;

/** エージェントの起動を終えられなかった理由。上限(`LIMIT_STOP_REASONS`)か、ほかの誤り(`agent_error`)である。 */
export type RefutationLaunchStop = (typeof LAUNCH_STOP_REASONS)[number];

/**
 * 反証を終えられなかった理由の値。
 *
 * `no_report` は、決まった形の反論を2回頼んでも得られなかったこと、`unreadable_record` は、保存した記録を読み戻せなかったことである(読み戻すときだけ付ける)。
 */
const REFUTATION_FAILURE_REASONS = [
  ...LAUNCH_STOP_REASONS,
  "no_report",
  "unreadable_record",
] as const;

export type RefutationFailureReason =
  (typeof REFUTATION_FAILURE_REASONS)[number];

/** 反論への答えを得られなかった理由の値。`no_answer` は、決まった形の答えを2回頼んでも得られなかったことである。 */
export const REFUTATION_ANSWER_STOPS = [
  ...LAUNCH_STOP_REASONS,
  "no_answer",
] as const;

export type RefutationAnswerStop = (typeof REFUTATION_ANSWER_STOPS)[number];

/** 反証の結果の値。`refuted` は反証した、`failed` は終えられなかった、`skipped` は見送ったことである。 */
export const REFUTATION_OUTCOMES = ["refuted", "failed", "skipped"] as const;

/** 反証を見送った理由と、終えられなかった理由の値。 */
export const REFUTATION_REASONS = [
  ...REFUTATION_SKIP_REASONS,
  ...REFUTATION_FAILURE_REASONS,
] as const;

/** 反証の前に書いた設計と、それを書くのに使った金額と時間。 */
export type DesignDraftRecord = {
  readonly runId: string;
  readonly draft: Design;
  readonly draftCostUsd: number;
  readonly draftActiveMs: number;
  readonly createdAt: Date;
};

/** 反証役から受け取った反論と、除いた反論。 */
export type ReceivedObjections = {
  readonly objections: readonly Objection[];
  readonly dropped: readonly DroppedObjection[];
};

/** 反証の結果。 */
export type RefutationResult =
  | {
      /** 反証した。反論が1件もなくても、この値である。崩せなかったことは、設計が正しい証明ではない。 */
      readonly outcome: "refuted";
      readonly reason: null;
      /** 印の強い順。 */
      readonly objections: readonly DecidedObjection[];
      readonly dropped: readonly DroppedObjection[];
      /** 反論があるのに、答えを得られなかった理由。答えを得たか、反論がなければ null。 */
      readonly answerStop: RefutationAnswerStop | null;
    }
  | {
      readonly outcome: "failed";
      readonly reason: RefutationFailureReason;
    }
  | { readonly outcome: "skipped"; readonly reason: RefutationSkipReason };

/** 終えた反証の記録。 */
export type FinishedDesignRefutation = {
  readonly state: "finished";
  readonly runId: string;
  readonly createdAt: Date;
  /** 反証役のセッションが使った金額(米ドル)。答えの分は、設計の金額(`RunDesign.costUsd`)に入る。 */
  readonly costUsd: number;
  /** 反証役のセッションの起動に使った時間(ミリ秒)。 */
  readonly activeMs: number;
} & RefutationResult;

/**
 * 設計の反証の記録。実行ごとに1件である。
 *
 * 止まった後に、設計を書き直さずに続けられるよう、段を終えるたびに書き換える。
 * - `drafted`: 設計を書いた。反証は、まだ終えていない
 * - `objected`: 反論を受け取った。答えは、まだ終えていない
 * - `finished`: 終えた。設計(`RunDesign`)と、同じトランザクションで書く
 */
export type DesignRefutation =
  | ({ readonly state: "drafted" } & DesignDraftRecord)
  | ({ readonly state: "objected" } & DesignDraftRecord & ReceivedObjections)
  | FinishedDesignRefutation;

/**
 * 反証をしない理由を決める。
 *
 * 実装を始める分を残せないときは、反証を見送る。反証のために、書けた設計の実装を失わないためである。
 * 理由が両方に当たるときは、金額を先に返す。
 *
 * 要る額は、反証(`refutationNeed`)と答えのそれぞれの分に、予備を足した額である。上限を上げても、見送りは増えない。
 *
 * @param left 実行の金額と時間の残り。
 * @param limits 反証と、反論への答えの、効いている上限。
 * @returns しない理由。するなら undefined。
 */
export function refutationSkipReason(
  left: RunLeft,
  limits: { readonly refutation: StageLimit; readonly answer: StageLimit },
): RefutationSkipReason | undefined {
  return shortageOf(
    left,
    [
      refutationNeed(limits.refutation),
      lesserLimit(limits.answer, REFUTATION_ANSWER_LIMIT),
    ],
    DESIGN_REFUTATION_LIMITS,
  );
}

/** 反証役が書いた反論。形は確かめてあり、長さと証拠は、まだ見ていない。 */
export type ObjectionDraft = Omit<Objection, "evidence"> & {
  /** `src/a.ts:12`、`受け入れ条件 3`、`守る条件 2` の形の文。 */
  readonly evidence: readonly string[];
};

/**
 * 反証役が書いた反論の、長さをそろえ、証拠の文を読む。並びと件数は変えない。
 *
 * @param drafts 形を確かめた反論。
 * @returns 長さをそろえた反論。見出しと本文と証拠は、空になることがある。
 */
export function readObjections(
  drafts: readonly ObjectionDraft[],
): readonly Objection[] {
  const limits = OBJECTION_LIMITS;
  // 切ったことは、伝えない。証拠が揃っていれば、設計のエージェントは、場所を読んで確かめられる。
  const tally: Tally = { truncated: false };
  return drafts.map((draft) => ({
    ...draft,
    title: oneLine(draft.title, limits.title, tally),
    body: clip(draft.body, limits.body, tally),
    evidence: draft.evidence
      .slice(0, limits.evidence)
      .flatMap((text) => readEvidence(oneLine(text, limits.path, tally))),
  }));
}

/** 要件の条件を指す証拠の書き方。頼みの文と、読み方が、同じ語を使う。 */
export const CONDITION_EVIDENCE_WORDS = {
  criterion: "受け入れ条件",
  constraint: "守る条件",
} as const;

// 証拠の文1つを読む。条件の番号でなければ、ファイルのパスとみなす。空の文は、証拠にしない。
function readEvidence(written: string): ObjectionEvidence[] {
  const text = written.replaceAll("`", "").trim();
  if (text === "") return [];
  for (const kind of ["criterion", "constraint"] as const) {
    const rest = text.startsWith(CONDITION_EVIDENCE_WORDS[kind])
      ? text.slice(CONDITION_EVIDENCE_WORDS[kind].length)
      : undefined;
    const number = /^\D{0,3}(\d+)$/.exec(rest ?? "")?.[1];
    if (number !== undefined) return [{ kind, number: Number(number) }];
  }
  // 行の範囲(`12-20`)は、始まりの行だけを残す。
  const [, path = text, line] = /^(.+?):(\d+)(?:-\d+)?$/.exec(text) ?? [];
  return [
    {
      kind: "code",
      path: path.replace(/^\.\//, ""),
      line: line === undefined ? null : Number(line),
    },
  ];
}

/**
 * 反論の証拠が指すファイルのパスを、重ねずに並べる。
 *
 * @param objections 読んだ反論(`readObjections`)。
 */
export function evidencePaths(
  objections: readonly Objection[],
): readonly string[] {
  return [
    ...new Set(
      objections.flatMap(({ evidence }) =>
        evidence.flatMap((one) => (one.kind === "code" ? [one.path] : [])),
      ),
    ),
  ];
}

/** 証拠を確かめるための事実。 */
export type EvidenceFacts = {
  /** ファイルの行の数。着手のコミットにないパスは、持たない。 */
  readonly lines: ReadonlyMap<string, number>;
  /** 要件の受け入れ条件の件数。要件がなければ 0。 */
  readonly criteria: number;
  /** 要件の守る条件の件数。要件がなければ 0。 */
  readonly constraints: number;
};

// 数が、1から `count` までの整数か。
const within = (value: number, count: number): boolean =>
  Number.isInteger(value) && value >= 1 && value <= count;

function evidenceExists(
  evidence: ObjectionEvidence,
  { lines, criteria, constraints }: EvidenceFacts,
): boolean {
  switch (evidence.kind) {
    case "code": {
      const count = lines.get(evidence.path);
      return (
        count !== undefined &&
        (evidence.line === null || within(evidence.line, count))
      );
    }
    case "criterion":
      return within(evidence.number, criteria);
    case "constraint":
      return within(evidence.number, constraints);
  }
}

/** 反論1件を確かめた結果。`reason` は受け取らない理由で、受け取れるなら undefined。 */
export type CheckedObjection = {
  readonly objection: Objection;
  readonly reason: Exclude<ObjectionDropReason, "over_count"> | undefined;
};

/**
 * 反論ごとに、証拠が本当にあるかを確かめる。
 *
 * 確かめるのは、場所と番号があることだけである。証拠が反論を支えるかは、設計のエージェントが読んで決める。
 * ない証拠は落とし、1つでも残れば受け取る。
 *
 * @param objections 読んだ反論(`readObjections`)。
 * @param facts ファイルの行の数と、要件の件数。
 * @returns 渡した並びのままの結果。
 */
export function checkObjections(
  objections: readonly Objection[],
  facts: EvidenceFacts,
): readonly CheckedObjection[] {
  return objections.map((objection) => {
    const { title, body, evidence } = objection;
    if (title === "" || body === "" || evidence.length === 0) {
      return { objection, reason: "no_evidence" };
    }
    const found = evidence.filter((one) => evidenceExists(one, facts));
    return found.length === 0
      ? { objection, reason: "evidence_not_found" }
      : { objection: { ...objection, evidence: found }, reason: undefined };
  });
}

/**
 * 頼み直しの答えを、初めの答えに足し合わせる。
 *
 * 頼み直すのは、受け取れなかった反論だけなので、初めに受け取れた反論は、頼み直しの答えになくても残す。
 * 頼み直しの答えにない、受け取れなかった反論も、除いた記録に残るよう、受け取らない理由を付けたまま返す。
 * 同じ反論かは、見出しで見分ける。頼みの文が、見出しを変えないよう伝える。
 *
 * @param first 初めの答えを確かめた結果(`checkObjections`)。
 * @param retried 頼み直しの答えを確かめた結果。
 */
export function joinRetried(
  first: readonly CheckedObjection[],
  retried: readonly CheckedObjection[],
): readonly CheckedObjection[] {
  const accepted = first.filter(({ reason }) => reason === undefined);
  const titlesOf = (checked: readonly CheckedObjection[]) =>
    new Set(checked.map(({ objection }) => objection.title));
  const known = titlesOf(accepted);
  const added = retried.filter(({ objection }) => !known.has(objection.title));
  const again = titlesOf(added);
  return [
    ...accepted,
    ...added,
    ...first.filter(
      ({ objection, reason }) =>
        reason !== undefined && !again.has(objection.title),
    ),
  ];
}

/**
 * 確かめた反論を、受け取るものと、除くものに分ける。受け取るものは、印の強い順に並べ、件数の上限で切る。
 *
 * @param checked 確かめた反論(`checkObjections`)。
 */
export function receiveObjections(
  checked: readonly CheckedObjection[],
): ReceivedObjections {
  const strength = ({ label }: Objection) => OBJECTION_LABELS.indexOf(label);
  const kept = checked
    .flatMap(({ objection, reason }) =>
      reason === undefined ? [objection] : [],
    )
    .toSorted((a, b) => strength(a) - strength(b));
  const drop = (
    { label, title }: Objection,
    reason: ObjectionDropReason,
  ): DroppedObjection => ({ label, title, reason });
  return {
    objections: kept.slice(0, OBJECTION_LIMITS.objections),
    dropped: [
      ...checked.flatMap(({ objection, reason }) =>
        reason === undefined ? [] : [drop(objection, reason)],
      ),
      ...kept
        .slice(OBJECTION_LIMITS.objections)
        .map((objection) => drop(objection, "over_count")),
    ],
  };
}

/** 反論の、印ごとの件数と、答えごとの件数。 */
type ObjectionCounts = {
  readonly labels: Readonly<Record<ObjectionLabel, number>>;
  readonly answers: Readonly<
    Record<ObjectionAnswer["status"] | "unanswered", number>
  >;
};

/**
 * 反論を、印ごとと、答えごとに数える。文を返さない入口(MCP)が使う。
 *
 * @param objections 反論と、その答え。
 */
export function objectionCountsOf(
  objections: readonly Pick<DecidedObjection, "label" | "answer">[],
): ObjectionCounts {
  const labelled = (label: ObjectionLabel) =>
    objections.filter((objection) => objection.label === label).length;
  const answered = (status: ObjectionAnswer["status"] | undefined) =>
    objections.filter(({ answer }) => answer?.status === status).length;
  return {
    labels: {
      must: labelled("must"),
      nits: labelled("nits"),
      imo: labelled("imo"),
    },
    answers: {
      fixed: answered("fixed"),
      declined: answered("declined"),
      unanswered: answered(undefined),
    },
  };
}

/**
 * 人に見せずに進んではいけない反論が残ったか。
 *
 * MUST の反論が、直されずに残ったときである。直さないと決めたものと、答えを得られなかったものがある。
 * 記録を読み戻せないときも、残ったかを言えないので、残ったものとして扱う。
 *
 * @param refutation 終えた反証の記録。
 */
export function leavesMust(refutation: RefutationResult): boolean {
  return (
    refutation.reason === "unreadable_record" ||
    (refutation.outcome === "refuted" &&
      refutation.objections.some(
        ({ label, answer }) => label === "must" && answer?.status !== "fixed",
      ))
  );
}

/** 値が、反証をしなかった理由かを答える。DB の列は検査しないので、読み戻すときに使う。 */
export function isRefutationSkipReason(
  value: string | null,
): value is RefutationSkipReason {
  return isOneOf(REFUTATION_SKIP_REASONS, value);
}

/** 値が、反証を終えられなかった理由かを答える。DB の列は検査しないので、読み戻すときに使う。 */
export function isRefutationFailureReason(
  value: string | null,
): value is RefutationFailureReason {
  return isOneOf(REFUTATION_FAILURE_REASONS, value);
}

/** 値が、答えを得られなかった理由かを答える。DB の列は検査しないので、読み戻すときに使う。 */
export function isRefutationAnswerStop(
  value: string | null,
): value is RefutationAnswerStop {
  return isOneOf(REFUTATION_ANSWER_STOPS, value);
}
