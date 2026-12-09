import { rmSync, statSync, writeFileSync } from "node:fs";

/** 印のファイルを、取り残しとみなす古さ。プロセスの番号が使い回されたときのため。 */
export const MARKER_STALE_AFTER_MS = 60 * 60 * 1000;

function createExclusively(path: string): boolean {
  try {
    writeFileSync(path, "", { flag: "wx" });
    return true;
  } catch {
    return false;
  }
}

/**
 * 印のファイルを、排他的に作る。複数のプロセスのうち、1つだけが成功する。
 *
 * @param path 印のファイルのパス。
 * @param now 現在の時刻（ミリ秒）。
 * @returns 作れたら true。すでに誰かが作っていたら false。
 *     1時間より古い印は、取り残しとみなして作り直す。
 */
export function claimMarker(path: string, now: number): boolean {
  if (createExclusively(path)) return true;
  try {
    if (now - statSync(path).mtimeMs <= MARKER_STALE_AFTER_MS) return false;
    rmSync(path, { force: true });
  } catch {
    return false;
  }
  return createExclusively(path);
}
