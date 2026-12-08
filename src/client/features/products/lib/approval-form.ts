import { z } from "zod";

import type {
  ApprovalConfig,
  PreparationSummary,
} from "@/client/features/products/api/products-api";
import { parseStored } from "@/client/lib/draft";

/** `setup` の1行。`id` は、行を足し消ししても行を見分けるための、画面だけの ID。 */
type CommandRow = { readonly id: string; readonly run: string };

/** `checks` の1行。 */
type CheckRow = {
  readonly id: string;
  readonly name: string;
  readonly run: string;
};

/** `protectedPaths` の1行。 */
type PathRow = { readonly id: string; readonly path: string };

/**
 * 確かめのダイアログの入力。
 *
 * `prTemplate` は欄の文字で、空ならテンプレートを使わない(送るときは null)。
 * `claudeMd` は、案の `CLAUDE.md` を足すスイッチ。案が `CLAUDE.md` を持たないときは、スイッチを出さず、いつも偽である。
 */
export type ApprovalFormValues = {
  readonly setup: readonly CommandRow[];
  readonly checks: readonly CheckRow[];
  readonly prTemplate: string;
  readonly protectedPaths: readonly PathRow[];
  readonly claudeMd: boolean;
};

/** 確かめのダイアログの入力の元になる、設定と `CLAUDE.md` を足すかの組。初めの値と、保存した下書きの形である。 */
export type ApprovalDraft = {
  readonly config: ApprovalConfig;
  readonly claudeMd: boolean;
};

/** 行を足し消しできる並びの名前。 */
export type ApprovalList = "setup" | "checks" | "protectedPaths";

type AwaitingApproval = Extract<
  PreparationSummary,
  { kind: "awaiting_approval" }
>;

/**
 * 行の ID を作る関数を返す。ダイアログごとに1つ作り、呼ぶたびに新しい ID を返す。
 *
 * @returns 呼ぶたびに `row-1`、`row-2` … を返す関数。
 */
export function createRowIds(): () => string {
  let count = 0;
  return () => {
    count += 1;
    return `row-${count}`;
  };
}

/**
 * ダイアログを開いたときの、初めの値を決める。保存した承認があればそれ、なければ案のコマンドにする。
 *
 * @param preparation 承認待ちのリポジトリの準備の表示の値。
 * @returns 初めの値。
 */
export function initialApproval(
  preparation: Pick<AwaitingApproval, "draft" | "approval">,
): ApprovalConfig {
  const source = preparation.approval ?? {
    setup: preparation.draft.setup.map((command) => command.run),
    checks: preparation.draft.checks,
    prTemplate: preparation.draft.prTemplate,
    protectedPaths: preparation.draft.protectedPaths,
  };
  return {
    setup: [...source.setup],
    checks: source.checks.map(({ name, run }) => ({ name, run })),
    prTemplate: source.prTemplate,
    protectedPaths: [...source.protectedPaths],
  };
}

/**
 * 設定と `CLAUDE.md` を足すかを、ダイアログの入力にする。行には、新しい ID を付ける。
 *
 * @param draft 設定と、`CLAUDE.md` を足すか。
 * @param nextId 行の ID を作る関数(`createRowIds`)。
 * @returns 入力。
 */
export function toFormValues(
  draft: ApprovalDraft,
  nextId: () => string,
): ApprovalFormValues {
  const { config, claudeMd } = draft;
  return {
    setup: config.setup.map((run) => ({ id: nextId(), run })),
    checks: config.checks.map(({ name, run }) => ({ id: nextId(), name, run })),
    prTemplate: config.prTemplate ?? "",
    protectedPaths: config.protectedPaths.map((path) => ({
      id: nextId(),
      path,
    })),
    claudeMd,
  };
}

/**
 * ダイアログの入力を、送る設定にする。
 *
 * 値は整えずに、そのまま送る。決まりに合うかは、サーバーが確かめる(docs/ui/principles.md の「フォーム」)。
 * `CLAUDE.md` を足すかは、設定ではないので含めない。
 *
 * @param values 入力。
 * @returns 設定。`prTemplate` の欄が空なら null。
 */
export function toApprovalConfig(values: ApprovalFormValues): ApprovalConfig {
  return {
    setup: values.setup.map((row) => row.run),
    checks: values.checks.map(({ name, run }) => ({ name, run })),
    prTemplate: values.prTemplate === "" ? null : values.prTemplate,
    protectedPaths: values.protectedPaths.map((row) => row.path),
  };
}

const DRAFT_KEY = "preparation-approval-draft";

/**
 * 1つのリポジトリの、確かめのダイアログの下書きのキーの頭。
 *
 * 承認できるのは、最新の試みの今の版だけなので、同じ頭のほかのキーの下書きは、もう使わない。
 *
 * @param repositoryId リポジトリの行の ID。
 * @returns キーの頭。
 */
export function approvalDraftPrefix(repositoryId: string): string {
  return `${DRAFT_KEY}:${repositoryId}:`;
}

/**
 * 確かめのダイアログの下書きのキー。試みと版ごとに分ける。
 *
 * @param repositoryId リポジトリの行の ID。
 * @param preparationId ダイアログを開いたときの試みの ID。
 * @param version ダイアログを開いたときの版。
 * @returns localStorage のキー。
 */
export function approvalDraftKey(
  repositoryId: string,
  preparationId: string,
  version: number,
): string {
  return `${approvalDraftPrefix(repositoryId)}${preparationId}:${version}`;
}

// 下書きの形。送る設定に、`CLAUDE.md` を足すかを添えた形で持つ。知らないキーを持つ下書きは、読めないものとして捨てる。
const draftSchema = z.strictObject({
  setup: z.array(z.string()),
  checks: z.array(z.strictObject({ name: z.string(), run: z.string() })),
  prTemplate: z.string().nullable(),
  protectedPaths: z.array(z.string()),
  claudeMd: z.boolean(),
});

// 下書きに保存する形。入力を通した形(鍵の順、空のテンプレートを null)に揃える。
function draftJson(values: ApprovalFormValues): string {
  return JSON.stringify({
    ...toApprovalConfig(values),
    claudeMd: values.claudeMd,
  });
}

/**
 * ダイアログの入力を、下書きとして保存する文字列にする。
 *
 * @param values 入力。
 * @param initial ダイアログを開いたときの、初めの値。
 * @returns 保存する文字列。入力が初めの値と同じなら null で、下書きを消すことを表す。
 */
export function serializeApprovalDraft(
  values: ApprovalFormValues,
  initial: ApprovalDraft,
): string | null {
  const serialized = draftJson(values);
  // 初めの値も、入力を通した形に揃えて比べる。
  const start = draftJson(toFormValues(initial, () => ""));
  return serialized === start ? null : serialized;
}

/**
 * 保存した下書きを、設定と `CLAUDE.md` を足すかに戻す。
 *
 * @param saved localStorage から読んだ値。保存がなければ null。
 * @returns 設定と、`CLAUDE.md` を足すか。読めない値なら undefined。
 */
export function parseApprovalDraft(
  saved: string | null,
): ApprovalDraft | undefined {
  const stored = parseStored(saved, draftSchema);
  if (stored === undefined) return undefined;
  const { claudeMd, ...config } = stored;
  return { config, claudeMd };
}

/**
 * 並びの末尾に行を足す。
 *
 * @param rows 並び。
 * @param row 足す行。
 * @returns 足した後の並び。
 */
export function appendRow<R>(rows: readonly R[], row: R): R[] {
  return [...rows, row];
}

/**
 * 並びの1行を変える。
 *
 * @param rows 並び。
 * @param id 変える行の ID。
 * @param change 変える値。
 * @returns 変えた後の並び。
 */
export function updateRow<R extends { readonly id: string }>(
  rows: readonly R[],
  id: string,
  change: Partial<Omit<R, "id">>,
): R[] {
  return rows.map((row) => (row.id === id ? { ...row, ...change } : row));
}

/**
 * 並びから1行を消す。
 *
 * @param rows 並び。
 * @param id 消す行の ID。
 * @returns 消した後の並び。
 */
export function withoutRow<R extends { readonly id: string }>(
  rows: readonly R[],
  id: string,
): R[] {
  return rows.filter((row) => row.id !== id);
}

/**
 * 行を消した後に、フォーカスを移す行を決める。消すボタンが行ごと消えるため。
 *
 * @param rows 消す前の並び。
 * @param id 消す行の ID。
 * @returns 次の行があればその ID、なければ前の行の ID。どちらもなければ null で、並びの「足す」へ移すことを表す。
 */
export function rowAfterRemoval(
  rows: readonly { readonly id: string }[],
  id: string,
): string | null {
  const index = rows.findIndex((row) => row.id === id);
  return rows[index + 1]?.id ?? rows[index - 1]?.id ?? null;
}
