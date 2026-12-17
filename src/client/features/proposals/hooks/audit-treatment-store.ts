import type { AuditProposalTreatment } from "@/shared/api-types";

// 案の番号ごとの、保存の列。同じ案への保存を、前の保存が終わってから送る。サーバーに届く順が入れ替わらないようにするため。
const chains = new Map<number, Promise<unknown>>();

// 案の番号ごとの、最後に保存できた(か、読み込んだ)扱い。「元に戻す」が、いまの扱いを確かめるのに使う。
const known = new Map<number, AuditProposalTreatment>();

// 案の番号ごとの、見送ったことを知らせたトーストの ID。選び直したら、閉じる。
const toasts = new Map<number, string | number>();

/**
 * 保存を、同じ案の前の保存の後ろに並べて実行する。
 *
 * 前の保存が失敗しても、次の保存は実行する。
 *
 * @param number 案の番号。
 * @param save 保存する関数。
 * @returns 保存の結果。
 */
export function enqueueSave(
  number: number,
  save: () => Promise<boolean>,
): Promise<boolean> {
  const task = (chains.get(number) ?? Promise.resolve()).then(save, save);
  chains.set(
    number,
    task.catch(() => undefined),
  );
  return task;
}

/** 案の、いま保存してある扱いを覚える。 */
export function rememberTreatment(
  number: number,
  treatment: AuditProposalTreatment,
): void {
  known.set(number, treatment);
}

/** 案の、いま保存してある扱い。まだ覚えていなければ undefined。 */
export function knownTreatment(
  number: number,
): AuditProposalTreatment | undefined {
  return known.get(number);
}

/** 見送ったことを知らせたトーストの ID を覚える。 */
export function rememberToast(number: number, id: string | number): void {
  toasts.set(number, id);
}

/**
 * 覚えているトーストの ID を取り出す。取り出した ID は忘れる。
 *
 * @returns ID。なければ undefined。
 */
export function takeToast(number: number): string | number | undefined {
  const id = toasts.get(number);
  toasts.delete(number);
  return id;
}
