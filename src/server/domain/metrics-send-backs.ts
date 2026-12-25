import type { ChangeRequestEntryKind } from "@/server/domain/change-request";
import type { GateDocument } from "@/server/domain/gate-document";
import type { CloseReason } from "@/server/domain/run";

/**
 * 文書の門からのやり直しの戻り方。戻り元の門と、書き直させた文書の組である。
 *
 * - `requirements_gate_to_requirements`: 要件の門で、要件を書き直させた
 * - `design_gate_to_design`: 設計の門で、設計を書き直させた
 * - `design_gate_to_requirements`: 設計の門で、要件から書き直させた
 *
 * 理由の区分は持たない。記録には人が書いた注文の文しかなく、決まった理由の鍵がないため。
 */
export const GATE_REDO_ROUTES = [
  "requirements_gate_to_requirements",
  "design_gate_to_design",
  "design_gate_to_requirements",
] as const;

export type GateRedoRoute = (typeof GATE_REDO_ROUTES)[number];

/**
 * 文書のやり直しの、戻り元の門と戻り先の組を決める。
 *
 * 要件のやり直しは、要件の門でも設計の門でも頼める。
 * どちらの門で頼んだかは、やり直しを頼まれて終えた実行が、設計を書いていたかで分かる。
 * 門で止まるのは、その門の文書を書いた実行であり、要件の門で止まった実行は、まだ設計を書いていないため。
 *
 * @param document 書き直させた文書。
 * @param previousRunWroteDesign やり直しを頼まれて終えた実行が、設計を書いていたか。
 * @returns 戻り方。
 */
export function gateRedoRouteOf(
  document: GateDocument,
  previousRunWroteDesign: boolean,
): GateRedoRoute {
  if (document === "design") return "design_gate_to_design";
  return previousRunWroteDesign
    ? "design_gate_to_requirements"
    : "requirements_gate_to_requirements";
}

// 戻り方ごとに、分母にする門。
const GATE_OF_ROUTE = {
  requirements_gate_to_requirements: "requirements",
  design_gate_to_design: "design",
  design_gate_to_requirements: "design",
} as const satisfies Record<GateRedoRoute, GateDocument>;

/** 差し戻しと修正依頼の数字の計算に使う、記録から読んだもの。人とエージェントが書いた文は持たない。 */
export type SendBackInput = {
  /** 期間の中に頼んだ、文書のやり直しの戻り方。1件の頼みが1つの値である。 */
  readonly gateRedos: readonly GateRedoRoute[];
  /** 期間の中に、実行が文書を書いて門に着いた回数。 */
  readonly gateArrivals: Readonly<Record<GateDocument, number>>;
  /** 期間の中に始めた修正の実行の、依頼ごとの中身の種別。1つの依頼が1つの並びである。 */
  readonly changeRequestKinds: readonly (readonly ChangeRequestEntryKind[])[];
  /** 期間の中に、確認待ちの PR を閉じてやり直した回数ごとの、閉じた理由。null は、理由をまだ選んでいないもの。 */
  readonly pullRequestRedos: readonly (CloseReason | null)[];
  /** 期間の中に、PR を作って確認待ちに移った回数。 */
  readonly pullRequestsInReview: number;
};

/** 差し戻しと修正依頼の数字。件数と、比べるための分母を持つ。割合にはしない。 */
export type SendBackMetrics = {
  /** 文書のやり直しの、戻り方ごとの件数と、戻り元の門に着いた回数。 */
  readonly gateRedos: Readonly<
    Record<
      GateRedoRoute,
      { readonly count: number; readonly gateArrivals: number }
    >
  >;
  /** PR の確認待ちから、修正の実行へ戻した修正依頼。 */
  readonly changeRequests: {
    /** 依頼の数。 */
    readonly count: number;
    /** 中身の種別ごとの依頼の数。1つの依頼を、持つ種別のそれぞれに数えるので、合計は依頼の数と一致しない。 */
    readonly byKind: Readonly<Record<ChangeRequestEntryKind, number>>;
    /** PR を作って確認待ちに移った回数。 */
    readonly pullRequests: number;
  };
  /** PR の確認待ちから、PR を閉じて着手へ戻したやり直し。 */
  readonly pullRequestRedos: {
    readonly count: number;
    /** 閉じた理由ごとの数。`unset` はまだ選んでいないもの。 */
    readonly byCloseReason: Readonly<Record<CloseReason | "unset", number>>;
    /** PR を作って確認待ちに移った回数。 */
    readonly pullRequests: number;
  };
};

/** 記録が1件もないときの、計算に使うもの。 */
export const EMPTY_SEND_BACK_INPUT: SendBackInput = {
  gateRedos: [],
  gateArrivals: { requirements: 0, design: 0 },
  changeRequestKinds: [],
  pullRequestRedos: [],
  pullRequestsInReview: 0,
};

// 並びの中の、値の数。
function countOf<K extends string>(values: readonly K[], key: K): number {
  return values.filter((value) => value === key).length;
}

/**
 * 差し戻しと修正依頼の数字を計算する。
 *
 * 修正依頼の種別は、1つの依頼に同じ種別が何件あっても、1回だけ数える。
 *
 * @param input 記録から読んだもの。
 * @returns 戻り方ごとの件数と分母。
 */
export function computeSendBacks(input: SendBackInput): SendBackMetrics {
  const route = (key: GateRedoRoute) => ({
    count: countOf(input.gateRedos, key),
    gateArrivals: input.gateArrivals[GATE_OF_ROUTE[key]],
  });
  const kinds = input.changeRequestKinds.flatMap((entries) => [
    ...new Set(entries),
  ]);
  const kind = (key: ChangeRequestEntryKind) => countOf(kinds, key);
  const reasons = input.pullRequestRedos.map((reason) => reason ?? "unset");
  const reason = (key: CloseReason | "unset") => countOf(reasons, key);
  return {
    gateRedos: {
      requirements_gate_to_requirements: route(
        "requirements_gate_to_requirements",
      ),
      design_gate_to_design: route("design_gate_to_design"),
      design_gate_to_requirements: route("design_gate_to_requirements"),
    },
    changeRequests: {
      count: input.changeRequestKinds.length,
      byKind: {
        screen: kind("screen"),
        conflict: kind("conflict"),
        auto_conflict: kind("auto_conflict"),
        auto_ci: kind("auto_ci"),
        review_comment: kind("review_comment"),
        review: kind("review"),
        issue_comment: kind("issue_comment"),
        review_finding: kind("review_finding"),
      },
      pullRequests: input.pullRequestsInReview,
    },
    pullRequestRedos: {
      count: input.pullRequestRedos.length,
      byCloseReason: {
        intent: reason("intent"),
        approach: reason("approach"),
        defect: reason("defect"),
        too_big: reason("too_big"),
        other: reason("other"),
        unset: reason("unset"),
      },
      pullRequests: input.pullRequestsInReview,
    },
  };
}
