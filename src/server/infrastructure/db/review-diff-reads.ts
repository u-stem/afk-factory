import { z } from "zod";

import {
  type ReviewChanges,
  unreadFilesOf,
} from "@/server/domain/pull-request-review";

// 変更の範囲と、差分を返したファイルの列の形。ファクトリーが書いた値だが、読み戻すときに確かめる。
const FILES_SCHEMA = z.array(z.string());
const CHANGES_SCHEMA = z.object({ base: z.string(), files: FILES_SCHEMA });

// 文字列を JSON として読む。読めなければ undefined。
function jsonOf(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

/**
 * 変更の範囲の列を読み戻す。形が違う値は、範囲を決められなかったものとして扱う。読まなかったファイルを、誤って数えないため。
 *
 * @param text `pull_request_reviews.changes` の値。
 * @returns 範囲。NULL か、読めない値なら null。
 */
export function changesOf(text: string | null): ReviewChanges | null {
  if (text === null) return null;
  const parsed = CHANGES_SCHEMA.safeParse(jsonOf(text));
  return parsed.success ? parsed.data : null;
}

/**
 * 差分を返したファイルの列を読み戻す。形が違う値は、何も返していないものとして扱う。
 *
 * @param text `pull_request_reviews.diff_read_files` の値。
 * @returns パス。
 */
export function filesOf(text: string): readonly string[] {
  const parsed = FILES_SCHEMA.safeParse(jsonOf(text));
  return parsed.success ? parsed.data : [];
}

/**
 * レビューの記録の列から、PR が変えたファイルのうち、差分を返していないものを数える。
 *
 * @param changes `pull_request_reviews.changes` の値。
 * @param diffReadFiles `pull_request_reviews.diff_read_files` の値。
 * @returns 読まなかったファイル。範囲を決められなかったか、読めない値なら null。
 */
export function unreadFilesOfRow(
  changes: string | null,
  diffReadFiles: string,
): readonly string[] | null {
  return unreadFilesOf(changesOf(changes), filesOf(diffReadFiles));
}
