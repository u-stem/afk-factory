import type { DecisionEntry } from "@/server/domain/decision-entry";
import { DESIGN_LIMITS } from "@/server/domain/design";
import { REQUIREMENTS_LIMITS } from "@/server/domain/requirements";
import type { FailureKind, PauseReason, RunPhase } from "@/server/domain/run";
import {
  type GrantedCap,
  grantedCap,
  type LimitKind,
  type LimitOwner,
  ownerOf,
  type RunLeft,
  type StageLimit,
  type StageReserve,
} from "@/server/domain/stage-cap";
import { stripInvisibleCharacters } from "@/server/domain/untrusted-text";
import { countGraphemes, type Result } from "@/server/domain/validation";
import type { StatusChangeReason } from "@/server/domain/work-item-status";

/**
 * 確認の対象の文書。実装の前に、エージェントが書き、人が確かめて承認する文書である。
 *
 * 文書の名前は、工程の部品の名前(`StagePart`)と同じである。部品が、その文書を書く。
 * 要件(`requirements`)と設計(`design`)は、書く中身は違うが、記録、門、承認、やり直しの決まりが同じである。
 * 同じ決まりを、文書ごとに写さないよう、この表に違いだけを持つ。
 */
export const GATE_DOCUMENTS = {
  requirements: {
    phase: "defining_requirements",
    failureKind: "no_requirements",
    reviewReason: "requirements_review",
    redoReason: "requirements_redo",
    written: "requirements_written",
    approved: "requirements_approved",
    redone: "requirements_redone",
  },
  design: {
    phase: "designing",
    failureKind: "no_design",
    reviewReason: "design_review",
    redoReason: "design_redo",
    written: "design_written",
    approved: "design_approved",
    redone: "design_redone",
  },
} as const satisfies Record<
  string,
  {
    /** 文書を書く間の、実行の段階。 */
    readonly phase: RunPhase;
    /** 文書が書かれなかったときの、実行の失敗の種類。 */
    readonly failureKind: FailureKind;
    /** 門で止めた一時停止の理由。 */
    readonly reviewReason: PauseReason;
    /** やり直しの新しい実行が、始まるのを待つ一時停止の理由。 */
    readonly redoReason: PauseReason;
    /** 文書を書いて門で止めたときの、状態の履歴の理由。 */
    readonly written: StatusChangeReason;
    /** 人が承認したときの、状態の履歴の理由。 */
    readonly approved: StatusChangeReason;
    /** 人がやり直しを頼んだときの、状態の履歴の理由。 */
    readonly redone: StatusChangeReason;
  }
>;

/** 確認の対象の文書の名前。 */
export type GateDocument = keyof typeof GATE_DOCUMENTS;

/**
 * 文書ごとの処理から、文書に合うものを選んで呼ぶ。
 *
 * 全部の文書の分を書かないと、型が通らない。文書が増えると、この関数の型が通らなくなり、呼び出しをすべて見直せる。
 * 増えた文書が、別の文書の処理へ黙って落ちないため。
 *
 * @param document 文書の名前。
 * @param cases 文書ごとの処理。
 * @returns 選んだ処理の結果。
 */
export function byDocument<Requirements, Design>(
  document: GateDocument,
  cases: {
    readonly requirements: () => Requirements;
    readonly design: () => Design;
  },
): Requirements | Design {
  return cases[document]();
}

/** 確認の対象の文書の名前の並び。 */
export const GATE_DOCUMENT_NAMES = [
  "requirements",
  "design",
] as const satisfies readonly GateDocument[];

/**
 * 確認の対象の文書を書くセッションの、金額と時間の上限と、予備。上限は設定で変えられる(`stage-limits.ts`)。予備は設定にしない。
 *
 * `capUsd` と `capMs` は、文書のセッションに掛ける上限で、実行の上限の内側で効く。
 * 中断して再開した分も含め、文書の起動の合計に掛ける。
 * `reserveUsd` と `reserveMs` は、文書の後に、実装を始める分として、実行の残りに取っておく。
 * 実行の残りから予備を引いた分が、上限に足りないときは、その分まで上限を狭める(`documentCap`)。
 */
export type DocumentLimits = StageLimit & StageReserve;

/** 文書ごとの、文書を書くセッションの上限の既定と、予備。 */
export const DOCUMENT_LIMITS = {
  requirements: REQUIREMENTS_LIMITS,
  design: DESIGN_LIMITS,
} as const satisfies Record<GateDocument, DocumentLimits>;

/**
 * 1つの文書を書くセッションの上限を、実行がその後に書く文書の分も含めて答える。
 *
 * 金額と時間の上限(`capUsd`、`capMs`)は、文書自身のものである。
 * 予備(`reserveUsd`、`reserveMs`)は、この文書と、その後に書く文書の予備の合計にする。
 * 後に書く文書も、実装を始める分を残さなければ書けない。その分まで残してから、先の文書を書き終えるため。
 * 後に書く文書がなければ、文書自身の予備のままである。
 *
 * @param document 上限を知りたい文書。
 * @param after 実行が、この文書の後に書く文書。書かなければ空。
 * @param own この文書の、効いている上限。
 */
export function limitsWhileWriting(
  document: GateDocument,
  after: readonly GateDocument[],
  own: StageLimit,
): DocumentLimits {
  const reserved = [document, ...after].map((one) => DOCUMENT_LIMITS[one]);
  return {
    capUsd: own.capUsd,
    capMs: own.capMs,
    reserveUsd: reserved.reduce((sum, one) => sum + one.reserveUsd, 0),
    reserveMs: reserved.reduce((sum, one) => sum + one.reserveMs, 0),
  };
}

/**
 * 文書のやり直しの上限。要件と設計で同じ値である。
 *
 * `limit` は、1つの流れ(同じ作業のフォルダを使う実行の連なり)で、人が文書のやり直しを頼める回数である。
 * 最初の文書と合わせて、文書は最大で `limit + 1` 件になる。
 * この値は既定で、設定で変えられる(`count-limits.ts`)。
 * `noteMaxLength` は、人が添える注文の長さの上限(書記素の数)。設定にはしない。
 * 上限に達したら、やり直しは断る。人は、承認するか、中止するかを選べる。
 */
export const GATE_REDO_LIMITS = {
  limit: 2,
  noteMaxLength: 2000,
} as const;

/**
 * 文書のセッションに掛ける、役割の合計の上限を決める。
 *
 * 実行の残りから、実装を始める分(`limits` の予備)を引いた分が、上限に足りなければ、その分まで狭める。
 * 役割の合計は、中断した前の起動の分を含むので、すでに使った分を足して返す。
 *
 * @param limits 文書のセッションの上限と予備。
 * @param input `spent` は、文書の役割がすでに使った金額と時間。`left` は、実行の金額と時間の残り。
 * @returns 役割の合計の上限と、実行の残りで決まった種類。狭めた後に、使える分がなければ、足りない上限の種類(`budget` か `time`)と、その持ち主。金額を先に見る。
 */
export function documentCap(
  limits: DocumentLimits,
  input: {
    readonly spent: { readonly costUsd: number; readonly activeMs: number };
    readonly left: RunLeft;
  },
):
  | (GrantedCap & { readonly kind: "cap" })
  | {
      readonly kind: "short";
      readonly limit: LimitKind;
      readonly owner: LimitOwner;
    } {
  const cap = grantedCap(limits, { ...input, reserve: limits });
  if (cap.budgetUsd <= input.spent.costUsd) {
    return { kind: "short", limit: "budget", owner: ownerOf(cap, "budget") };
  }
  if (cap.timeMs <= input.spent.activeMs) {
    return { kind: "short", limit: "time", owner: ownerOf(cap, "time") };
  }
  return { kind: "cap", ...cap };
}

/**
 * 文書を、人が承認したかを答える。
 *
 * 承認した指紋が、今の文書の指紋と同じときだけ、承認したことになる。
 * 指紋は、読むときに保存した文から計算し直した値と確かめてある(`RunDesignRepository.findByRun` など)ので、人が見た文と同じ文である。
 *
 * @param document 実行の文書の指紋と、承認した指紋。
 */
export function documentApproved(document: {
  readonly digest: string;
  readonly approvedDigest: string | null;
}): boolean {
  return document.approvedDigest === document.digest;
}

/**
 * 人が文書のやり直しに添える注文を、決まりに合わせる。
 *
 * 前後の空白を除く。空なら断る(注文のないやり直しは、同じ文書を書かせ直すだけで、頼む意味がないため)。
 * 見えない文字(`stripInvisibleCharacters`)と空白だけの注文も、空として断る。何も読めない注文を、中身があるものとして、エージェントに渡さないため。
 * 断るかを決めるときだけ、見えない文字を除く。通した注文の中の見えない文字は、人が書いたまま残す(結合した絵文字の文字を、壊さないため)。
 * 上限は `GATE_REDO_LIMITS.noteMaxLength` で、書記素の数で数える。超えたら、切らずに断る。人の指示を、黙って欠かないため。
 *
 * @param note 人が書いた注文。
 * @returns 決まりに合えば前後の空白を除いた注文を、合わなければ理由を返す。
 */
export function validateRedoNote(note: string): Result<string> {
  const trimmed = note.trim();
  if (stripInvisibleCharacters(trimmed).trim() === "") {
    return { ok: false, errors: [{ field: "note", code: "required" }] };
  }
  const max = GATE_REDO_LIMITS.noteMaxLength;
  if (countGraphemes(trimmed) > max) {
    return { ok: false, errors: [{ field: "note", code: "too_long", max }] };
  }
  return { ok: true, value: trimmed };
}

/**
 * 流れの中の記録に添える、並びの印。
 *
 * `attempt` は、記録を書いた実行の回(`Run.attempt`)である。同じタスクの実行は、足した順に、1、2、3 と数える。
 * 流れの中の記録の新旧は、この数で決める。記録した時刻(`createdAt`)は、人に見せる値で、並びには使わない。
 * システムの時計が戻っても、新しい実行の記録が、古い実行の記録より古くならないため。
 */
export type InFlow<T> = T & { readonly attempt: number };

/**
 * 文書のやり直しのうち、ある回以後の実行が足したものを返す。
 *
 * 前の文書を書き直すと、その文書の後に書いた文書は、前の文書に合わせて書き直される。
 * 前の文書の古い版に合わせた、後ろの文書のやり直しは、新しい版の分に入れない。回は、前の文書の新しい版を書いた実行の回である。
 * 同じ回のものは、新しい版の分に入れる。数え漏らして、上限を越えさせないため。
 * 回がなければ(前の文書がないパターンの文書)、すべてを返す。
 * 回で比べるので、システムの時計が戻っても、数え違えない(`InFlow`)。
 *
 * @param redos 1つの流れで頼んだ、1つの文書のやり直し。
 * @param since この回以後の実行が足したものだけを返す。省くと、すべて。
 */
export function redosSince<R extends { readonly attempt: number }>(
  redos: readonly R[],
  since: number | undefined,
): readonly R[] {
  return since === undefined
    ? redos
    : redos.filter((redo) => redo.attempt >= since);
}

/**
 * 文書のやり直しを、もう1回頼めるかを答える。
 *
 * @param redone この流れで、その文書について、すでに頼んだやり直しの回数。前の文書を書き直した後は、新しい版の分だけを数える(`redosSince`)。
 * @param limit 頼める回数の上限(設定の `gateRedoLimit`)。
 */
export function mayRedo(redone: number, limit: number): boolean {
  return redone < limit;
}

/**
 * 文書のやり直し。人が、確認の門で、注文を添えて、文書を書き直させたこと。
 *
 * やり直しは、新しい実行(`runId`)を足し、前の実行(`previousRunId`)を終える。文書は、実行ごとに1件で書き換えないため。
 * 注文は、人か、利用者が判断を任せたエージェント(`entry` が `mcp`)が書いた文である。新しい実行の文書のセッションの頼みに、指示として渡し、どちらが書いたかを伝える。
 * 頼んだ時刻(`createdAt`)は、人に見せる値である。流れの中の並びは、実行の回で決める(`InFlow`)。
 */
export type GateRedo = {
  /** やり直しの文書を書く、新しい実行。 */
  readonly runId: string;
  /** やり直しを頼まれて終えた、前の実行。その文書が、やり直しの対象である。 */
  readonly previousRunId: string;
  /** 添えた注文。前後の空白を除いてある。 */
  readonly note: string;
  /** 注文を送った入口。入口を残す前のやり直しは null。 */
  readonly entry: DecisionEntry | null;
  /** 頼んだ時刻。 */
  readonly createdAt: Date;
};
