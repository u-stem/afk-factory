import type { BranchCommit } from "@/server/application/ports/git-workspace";
import { splitNul } from "@/server/infrastructure/git/diff-output";

/**
 * `git log -z --format=%H %P%n%B` の出力を、コミットの並びにする。
 *
 * 1行目は SHA と親の SHA を空白で区切ったもの、2行目からが本文である。親のないコミットでは、SHA の後に空白だけが残る。
 *
 * @param stdout git の標準出力。
 * @returns 出力の順のコミット。本文の末尾の改行と空白は落とす。
 */
export function parseBranchLog(stdout: string): BranchCommit[] {
  return splitNul(stdout).map((record) => {
    const newline = record.indexOf("\n");
    const header = record.slice(0, newline);
    // `%H %P` なので、SHA の後には必ず空白がある。
    const space = header.indexOf(" ");
    const parents = header
      .slice(space + 1)
      .split(" ")
      .filter((part) => part !== "");
    return {
      sha: header.slice(0, space),
      parentCount: parents.length,
      message: record.slice(newline + 1).trimEnd(),
    };
  });
}
