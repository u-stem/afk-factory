import type { RunChanges } from "@/server/application/ports/run-repository";

// JSON の文字列にする値。null は、列を NULL に戻す。
function toJson(value: object | null): string | null {
  return value === null ? null : JSON.stringify(value);
}

/**
 * 実行の書き換える値を、`runs` の列の値にする。
 *
 * 初期設定の JSON の列(案、承認、知らせ、確かめの結果)は、値を JSON の文字列にして書く。
 * 実行の保存先と、作業項目の状態と同じトランザクションで実行を書く保存先が、同じ変換を使う。
 * 送らなかった列(undefined)は、そのまま送らない。
 *
 * @param changes 実行の書き換える値。
 * @returns `runs` を書き換える値。
 */
export function toRunColumns(changes: RunChanges) {
  const { setupDraft, setupApproval, setupNotice, setupVerification, ...rest } =
    changes;
  return {
    ...rest,
    ...(setupDraft === undefined ? {} : { setupDraft: toJson(setupDraft) }),
    ...(setupApproval === undefined
      ? {}
      : { setupApproval: toJson(setupApproval) }),
    ...(setupNotice === undefined ? {} : { setupNotice: toJson(setupNotice) }),
    ...(setupVerification === undefined
      ? {}
      : { setupVerification: toJson(setupVerification) }),
  };
}
