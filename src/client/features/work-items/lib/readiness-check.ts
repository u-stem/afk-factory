import type {
  AddWorkItemBody,
  ReadinessCheckResult,
  WorkItemReadiness,
} from "@/client/features/work-items/api/work-items-api";
import type { SaveFailure } from "@/client/features/work-items/lib/form-errors";
import {
  READINESS_AGENT_NOTES,
  readinessItemText,
} from "@/shared/readiness-text";

/**
 * 足す前の確かめの、ダイアログに出す文。
 *
 * 「1 分ほど」は、サーバーが1回の確かめを止める時間(`READINESS_LIMITS.timeoutMs`)の目安である。
 * クライアントは、サーバーの値を import できないので、ここに言い切らない形で書く。
 */
export const READINESS_TEXTS = {
  /** 操作の名前。 */
  button: "不足を確かめる",
  /** 回る印の間、読み上げに足す文。 */
  pending: "確かめています",
  checking: "確かめています。1 分ほどかかることがあります。",
  /** 判断であって保証ではないことを、言い切らない言い方で伝える。 */
  ready: "質問なしで進められそうです。",
  /** 確かめたのは文だけで、リポジトリは読んでいないこと。 */
  basis: "タイトルと説明の文だけで判断しています。",
  stale: "入力を変えたので変える前の結果です。",
  missingHeading: "足りないもの",
  /**
   * エージェントが挙げた足りない点の前に添える、1行。
   * エージェントが書いたものであること、読んだのはタイトルと説明の文だけであること、ファクトリーは確かめていないことを、まとめて伝える。
   * ファクトリーが決めたもの(プロダクトとリポジトリ)は、文から判断したものではないので、この行の外に置く。
   */
  agentNote:
    "エージェントがタイトルと説明の文だけから書いたもので、ファクトリーは確かめていません。",
  busy: "ほかの確かめが動いています。終わってからもう一度押してください。",
} as const;

/** 結果の領域に出している状態。 */
export type ReadinessView =
  | { readonly phase: "idle" }
  | { readonly phase: "checking" }
  | { readonly phase: "busy" }
  | {
      readonly phase: "done";
      readonly readiness: WorkItemReadiness;
      /** 確かめたときの入力。今の入力と違えば、結果は変える前のもの。 */
      readonly key: string;
    };

/** 何も出していない状態。 */
export const IDLE_VIEW: ReadinessView = { phase: "idle" };

/**
 * 確かめを送った入力を、比べられる文字列にする。
 *
 * @param body 確かめに送る本文。
 */
export function readinessKey(body: AddWorkItemBody): string {
  return JSON.stringify(body);
}

/**
 * 出している結果が、今の入力より前のものかを答える。
 *
 * @param view 結果の領域に出している状態。
 * @param key 今の入力(`readinessKey`)。
 * @returns 結果があり、確かめたときの入力と今の入力が違えば true。
 */
export function isStale(view: ReadinessView, key: string): boolean {
  return view.phase === "done" && view.key !== key;
}

/** 確かめの結果を受けて、フォームに知らせること。 */
export type CheckOutcome =
  /** 入力は決まりに合った(結果を出す)。欄に残っていたエラーは、もう当たらない。 */
  | { readonly kind: "valid" }
  /** ほかの確かめが動いている。入力は変えていないので、欄のエラーには触れない。 */
  | { readonly kind: "busy" }
  /** 欄かフォームに出す失敗。保存に失敗したときと同じ形で、同じ道を通る。 */
  | { readonly kind: "failed"; readonly failure: SaveFailure };

/**
 * 確かめの結果を、領域に出す状態と、フォームに知らせることに分ける。
 *
 * 失敗したときは、領域を空に戻す。失敗の文は、欄かダイアログの下端に出る。
 *
 * @param result API の結果。
 * @param key 確かめを送った入力(`readinessKey`)。
 */
export function settleCheck(
  result: ReadinessCheckResult,
  key: string,
): { readonly view: ReadinessView; readonly outcome: CheckOutcome } {
  if (result.ok) {
    return {
      view: { phase: "done", readiness: result.readiness, key },
      outcome: { kind: "valid" },
    };
  }
  if (result.reason === "busy") {
    return { view: { phase: "busy" }, outcome: { kind: "busy" } };
  }
  return {
    view: IDLE_VIEW,
    outcome: {
      kind: "failed",
      failure:
        result.reason === "invalid"
          ? { reason: "invalid", errors: result.errors }
          : { reason: result.reason },
    },
  };
}

/**
 * 結果の見せ方。
 *
 * - `ready`: 足りないものがなく、エージェントが判断を返した
 * - `missing`: 足りないものがある。ファクトリーが決めたものと、エージェントが書いたものを分ける
 * - `unjudged`: エージェントが判断を返せなかった。ファクトリーが決めたものと、その理由を出す
 */
export type ReadinessSummary =
  | { readonly kind: "ready" }
  | {
      readonly kind: "missing";
      readonly factory: readonly string[];
      readonly agent: readonly string[];
    }
  | {
      readonly kind: "unjudged";
      readonly factory: readonly string[];
      readonly note: string;
    };

/**
 * 確かめの答えを、見せ方に直す。
 *
 * ファクトリーが決めたもの(プロダクトとリポジトリ)は、着手できない理由と同じ文にする。
 * エージェントが書いたものは、文のまま渡す。出すときは文字として出す。
 *
 * @param readiness 確かめの答え。
 */
export function summarizeReadiness(
  readiness: WorkItemReadiness,
): ReadinessSummary {
  const factory = readiness.items
    .filter((item) => item.kind !== "description")
    .map(readinessItemText);
  const note = READINESS_AGENT_NOTES[readiness.agent];
  if (note !== null) return { kind: "unjudged", factory, note: `${note}。` };
  if (readiness.ready) return { kind: "ready" };
  return {
    kind: "missing",
    factory,
    agent: readiness.items
      .filter((item) => item.kind === "description")
      .map(readinessItemText),
  };
}

/**
 * 結果に添える小さな1行の文。入力を変えた後は、変える前の結果だと伝える。
 *
 * @param stale 結果が、入力を変える前のものか。
 * @param basis 入力を変えていないときに添える文。
 * @returns 添える文。添えるものがなければ undefined。
 */
export function readinessMetaText(
  stale: boolean,
  basis: string | undefined,
): string | undefined {
  return stale ? READINESS_TEXTS.stale : basis;
}
