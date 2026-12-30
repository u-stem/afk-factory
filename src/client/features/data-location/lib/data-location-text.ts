import type { DataLocation } from "@/client/features/data-location/api/data-location-api";
import { formatByteSize } from "@/shared/byte-size";

/** データのフォルダの大きさの、測りの様子。`bytes` が null なら、測れなかった。 */
export type WorkspaceUsage =
  | { readonly kind: "measuring" }
  | { readonly kind: "measured"; readonly bytes: number | null };

/** 「データの場所」に出す文字。 */
type DataLocationText = {
  readonly database: {
    /** 絶対パス。メモリの DB なら null で、パスの箱を出さない。 */
    readonly path: string | null;
    /** 名前の横に出す量。メモリの DB は「メモリ」と書く。 */
    readonly amount: string;
  };
  readonly workspace: {
    readonly path: string;
    readonly amount: string;
  };
  /** ディスクの空き。 */
  readonly free: string;
};

// 測れなかった量と、読めなかった空きに書く語。ほかの値は、そのまま出す。
const UNKNOWN = "不明";

function sizeText(bytes: number | null): string {
  return bytes === null ? UNKNOWN : formatByteSize(bytes);
}

function workspaceText(
  usage: WorkspaceUsage,
  lastBytes: number | null,
): string {
  const bytes = usage.kind === "measured" ? usage.bytes : null;
  if (bytes === null && lastBytes === null && usage.kind === "measuring") {
    return "計測中";
  }
  return sizeText(bytes ?? lastBytes);
}

/**
 * サーバーが答えた場所と、データのフォルダの測りの様子から、行に出す文字を決める。
 *
 * データのフォルダの量は、測り終えるまでと、測れなかったときは、前に測れた値を書く。
 * 前に測れた値もなければ、測っている間は「計測中」、測れなければ「不明」と書き、ほかの値は出したままにする。
 * 量の文字は、どれも1行に収まる短い語にする。値が入っても、行の高さと並びが動かないため。
 *
 * @param location サーバーが答えた場所。
 * @param usage データのフォルダの大きさの、測りの様子。
 * @returns 行に出す文字。
 */
export function describeDataLocation(
  location: DataLocation,
  usage: WorkspaceUsage,
): DataLocationText {
  const { database } = location;
  return {
    database: {
      path: database.path,
      amount: database.path === null ? "メモリ" : sizeText(database.bytes),
    },
    workspace: {
      path: location.workspace.path,
      amount: workspaceText(usage, location.workspace.lastBytes),
    },
    free: sizeText(location.freeBytes),
  };
}
