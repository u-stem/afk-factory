import { clip, lines, oneLine, type Tally } from "@/server/domain/report-text";
import { countGraphemes, type Result } from "@/server/domain/validation";

/**
 * 設計の、金額と時間の上限。設定にはしない。
 *
 * `capUsd` と `capMs` は、設計のセッションに掛ける上限で、実行の上限の内側で効く。
 * 中断して再開した分も含め、設計の起動の合計に掛ける。
 * `reserveUsd` と `reserveMs` は、設計の後に、実装を始める分として、実行の残りに取っておく。
 * 実行の残りから予備を引いた分が、上限に足りないときは、その分まで上限を狭める(`designCap`)。
 */
export const DESIGN_LIMITS = {
  capUsd: 2,
  capMs: 10 * 60_000,
  reserveUsd: 0.5,
  reserveMs: 5 * 60_000,
} as const;

/**
 * 設計のやり直しの上限。設定にはしない。
 *
 * `limit` は、1つの流れ(同じ作業のフォルダを使う実行の連なり)で、人が設計のやり直しを頼める回数である。
 * 最初の設計と合わせて、設計は最大で `limit + 1` 件になる。
 * `noteMaxLength` は、人が添える注文の長さの上限(書記素の数)。
 * 上限に達したら、設計のやり直しは断る。人は、承認するか、中止するかを選べる。
 */
export const DESIGN_REDO_LIMITS = {
  limit: 2,
  noteMaxLength: 2000,
} as const;

/**
 * 設計の、欄ごとの長さの上限(コードポイントの数)と、件数の上限。
 *
 * 上限を超えても、受け付けずに断らず、上限まで切る。設計した作業を、長さのために無駄にしないため。
 */
export const DESIGN_FIELD_LIMITS = {
  summary: 300,
  approach: 8000,
  files: 30,
  file: 200,
  openQuestions: 10,
  openQuestion: 300,
} as const;

/**
 * 設計。エージェントが、実装の前に、何をどう変えるかを書いたもの。
 *
 * 実装のセッションの最初の頼みに、計画として渡す。人が読んで承認する前の文でもあるので、エージェントが書いた文である。
 */
export type Design = {
  /** 設計の要約。1行。 */
  readonly summary: string;
  /** 何をどう変えるか。Markdown を使ってよい。 */
  readonly approach: string;
  /** 変える見込みのファイルのパス。空でもよい。 */
  readonly files: readonly string[];
  /** 実装の前に決まっていない点。空でもよい。 */
  readonly openQuestions: readonly string[];
};

/**
 * エージェントが埋めた欄。形(文字列と並び)は確かめてあり、長さと件数はまだ見ていない。
 */
export type DesignDraft = {
  readonly summary: string;
  readonly approach: string;
  readonly files: readonly string[];
  readonly openQuestions: readonly string[];
};

/**
 * エージェントが埋めた欄を、上限に収めた設計にする。
 *
 * 長さの上限を超えた欄は切る。件数の上限を超えた件は落とす。空の行は落とす。
 * 要約は、1行にする。改行と続く空白は、空白1つにする。ファイルと未決の点は、1行ずつにそろえる。
 * 要約か方針が空なら、設計にならないので undefined を返す。形が合わない答えと同じに扱い、呼ぶ側が頼み直す。
 *
 * @param draft 形を確かめた、エージェントの欄。
 * @returns 上限に収めた設計。要約か方針が空なら undefined。
 */
export function toDesign(draft: DesignDraft): Design | undefined {
  const limits = DESIGN_FIELD_LIMITS;
  const tally: Tally = { truncated: false };
  const summary = oneLine(draft.summary, limits.summary, tally);
  const approach = clip(draft.approach, limits.approach, tally);
  if (summary === "" || approach === "") return undefined;
  return {
    summary,
    approach,
    files: lines(draft.files, limits.files, limits.file, tally),
    openQuestions: lines(
      draft.openQuestions,
      limits.openQuestions,
      limits.openQuestion,
      tally,
    ),
  };
}

/**
 * 設計を、同じ設計なら同じ文字列になる形にする。内容の指紋(digest)を取る前の文字列である。
 *
 * 欄の順を固定した JSON にする。欄を足したときは、ここに足す。足さないと、その欄の違いが指紋に表れない。
 *
 * @param design 設計。
 */
export function canonicalDesignText(design: Design): string {
  return JSON.stringify([
    design.summary,
    design.approach,
    design.files,
    design.openQuestions,
  ]);
}

/**
 * 設計のセッションに掛ける、役割の合計の上限を決める。
 *
 * 実行の残りから、実装を始める分(`DESIGN_LIMITS` の予備)を引いた分が、上限に足りなければ、その分まで狭める。
 * 役割の合計は、中断した前の起動の分を含むので、すでに使った分を足して返す。
 *
 * @param input `spent` は、設計の役割がすでに使った金額と時間。`left` は、実行の金額と時間の残り。
 * @returns 役割の合計の上限。狭めた後に、使える分がなければ、足りない上限の種類(`budget` か `time`)。金額を先に見る。
 */
export function designCap(input: {
  readonly spent: { readonly costUsd: number; readonly activeMs: number };
  readonly left: { readonly budgetUsd: number; readonly timeMs: number };
}):
  | {
      readonly kind: "cap";
      readonly budgetUsd: number;
      readonly timeMs: number;
    }
  | { readonly kind: "short"; readonly limit: "budget" | "time" } {
  const { capUsd, capMs, reserveUsd, reserveMs } = DESIGN_LIMITS;
  const roomUsd = Math.min(
    capUsd - input.spent.costUsd,
    input.left.budgetUsd - reserveUsd,
  );
  if (roomUsd <= 0) return { kind: "short", limit: "budget" };
  const roomMs = Math.min(
    capMs - input.spent.activeMs,
    input.left.timeMs - reserveMs,
  );
  if (roomMs <= 0) return { kind: "short", limit: "time" };
  return {
    kind: "cap",
    budgetUsd: input.spent.costUsd + roomUsd,
    timeMs: input.spent.activeMs + roomMs,
  };
}

/** 実行ごとに記録した設計。設計のセッションが使った金額と時間と、内容の指紋を持つ。 */
export type RunDesign = Design & {
  readonly runId: string;
  /**
   * 設計の内容の指紋。設計の文字列(`canonicalDesignText`)の SHA-256 を、16進で書いた64文字。
   * 人の承認を、承認した内容に結ぶための値である。同じ設計なら同じ値になり、1文字でも変われば別の値になる。
   */
  readonly digest: string;
  /** 設計のセッションが使った金額(米ドル)。役割の合計である。 */
  readonly costUsd: number;
  /** 設計のセッションの起動に使った時間(ミリ秒)。役割の合計である。 */
  readonly activeMs: number;
  readonly createdAt: Date;
  /** 人が「この設計で進める」を押した時刻。承認していなければ null。 */
  readonly approvedAt: Date | null;
  /** 人が承認したときに見ていた設計の指紋。承認していなければ null。承認は1回だけ書き、書き換えない。 */
  readonly approvedDigest: string | null;
};

/** 記録する設計。指紋は、保存先が付ける。承認は、記録した後に、人が書く。 */
export type NewRunDesign = Omit<
  RunDesign,
  "digest" | "approvedAt" | "approvedDigest"
>;

/**
 * 設計を、人が承認したかを答える。
 *
 * 承認した指紋が、今の設計の指紋と同じときだけ、承認したことになる。
 * 指紋は、読むときに保存した文から計算し直した値と確かめてある(`RunDesignRepository.findByRun`)ので、人が見た文と同じ文である。
 *
 * @param design 実行の設計。
 */
export function designApproved(
  design: Pick<RunDesign, "digest" | "approvedDigest">,
): boolean {
  return design.approvedDigest === design.digest;
}

/**
 * 人が設計のやり直しに添える注文を、決まりに合わせる。
 *
 * 前後の空白を除く。空なら断る(注文のないやり直しは、同じ設計を書かせ直すだけで、頼む意味がないため)。
 * 上限は `DESIGN_REDO_LIMITS.noteMaxLength` で、書記素の数で数える。超えたら、切らずに断る。人の指示を、黙って欠かないため。
 *
 * @param note 人が書いた注文。
 * @returns 決まりに合えば前後の空白を除いた注文を、合わなければ理由を返す。
 */
export function validateDesignRedoNote(note: string): Result<string> {
  const trimmed = note.trim();
  if (trimmed === "") {
    return { ok: false, errors: [{ field: "note", code: "required" }] };
  }
  const max = DESIGN_REDO_LIMITS.noteMaxLength;
  if (countGraphemes(trimmed) > max) {
    return { ok: false, errors: [{ field: "note", code: "too_long", max }] };
  }
  return { ok: true, value: trimmed };
}

/**
 * 設計のやり直しを、もう1回頼めるかを答える。
 *
 * @param redone この流れで、すでに頼んだやり直しの回数。
 */
export function mayRedoDesign(redone: number): boolean {
  return redone < DESIGN_REDO_LIMITS.limit;
}

/**
 * 設計のやり直し。人が、設計の確認で、注文を添えて、設計を書き直させたこと。
 *
 * やり直しは、新しい実行(`runId`)を足し、前の実行(`previousRunId`)を終える。設計は、実行ごとに1件で書き換えないため。
 * 注文は、人が書いた文である。新しい実行の設計のセッションの頼みに、人の指示として渡す。
 */
export type DesignRedo = {
  /** やり直しの設計を書く、新しい実行。 */
  readonly runId: string;
  /** やり直しを頼まれて終えた、前の実行。その設計が、やり直しの対象である。 */
  readonly previousRunId: string;
  /** 人が添えた注文。前後の空白を除いてある。 */
  readonly note: string;
  /** 頼んだ時刻。 */
  readonly createdAt: Date;
};
