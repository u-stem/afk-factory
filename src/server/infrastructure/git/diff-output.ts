import { z } from "zod";

import type { TreeDiffEntry } from "@/server/application/ports/git-workspace";
import type { TreeChange } from "@/server/domain/ci-files";
import type { FileChange } from "@/server/domain/review-flags";

/** `git diff --raw` の1件。オブジェクトの ID は、ない側が 0 だけの並びになる。 */
export type RawEntry = TreeChange & {
  readonly oldOid: string;
  readonly newOid: string;
};

/** 足した行と消した行の数。 */
type LineCounts = { readonly added: number; readonly deleted: number };

// `--raw` の項目の頭。`:` を除いた後の、前の mode、後の mode、前の ID、後の ID、変わり方の5つ。
// 形が違えば、zod が例外を投げる。git の思わぬ出力を、黙って読み違えないため。
const RAW_HEADER = z.tuple([
  z.string(),
  z.string(),
  z.string(),
  z.string(),
  z.string(),
]);

// `--numstat -z` の1件。足した数、消した数、パス(タブを含みうるので、残りをつなぐ)。
const NUMSTAT_FIELDS = z.tuple([z.string(), z.string()], z.string());

// `ls-tree` の項目の頭。mode、種類、ID の3つ。
const TREE_HEADER = z.tuple([z.string(), z.string(), z.string()]);

const SYMLINK_MODE = "120000";

/**
 * NUL で区切られた出力を、空の要素を除いて分ける。
 *
 * @param stdout git の `-z` の出力。
 * @returns 区切った欄。
 */
export function splitNul(stdout: string): string[] {
  return stdout.split("\0").filter((part) => part !== "");
}

/**
 * `git diff` の変わり方の文字を、印の判断に使う3つに寄せる。
 *
 * 名前の変更は見つけさせないので `R` は来ない。種類の変更(`T`)は、変えたものとみなす。
 *
 * @param letter 変わり方の文字。
 * @returns 足した(`A`)、消した(`D`)、それ以外(`M`)。
 */
function changeStatus(letter: string): FileChange["status"] {
  return letter === "A" || letter === "D" ? letter : "M";
}

/**
 * `git diff --raw -z` の出力を読む。
 *
 * 各項目は、`:<前の mode> <後の mode> <前の ID> <後の ID> <変わり方>` の欄と、パスの欄が、NUL で並ぶ。
 *
 * @param stdout git の出力。
 * @returns 差分の項目。git の出力の順。
 */
export function parseRaw(stdout: string): RawEntry[] {
  const entries: RawEntry[] = [];
  let header: string | undefined;
  for (const field of splitNul(stdout)) {
    if (header === undefined) {
      header = field;
      continue;
    }
    const [oldMode, newMode, oldOid, newOid, letter] = RAW_HEADER.parse(
      header.slice(1).split(" "),
    );
    entries.push({
      status: changeStatus(letter),
      path: field,
      oldMode,
      newMode,
      oldOid,
      newOid,
    });
    header = undefined;
  }
  return entries;
}

/**
 * `git diff --numstat -z --text` の出力を、パスから行の数への表にする。
 *
 * 名前の変更を追わないので、各項目は `<足した>\t<消した>\t<パス>` の1つの欄である。
 *
 * @param stdout git の出力。
 * @returns パスから行の数への表。
 */
export function parseNumstat(stdout: string): ReadonlyMap<string, LineCounts> {
  return new Map(
    splitNul(stdout).map((field) => {
      const [added, deleted, ...path] = NUMSTAT_FIELDS.parse(field.split("\t"));
      return [
        path.join("\t"),
        { added: Number(added), deleted: Number(deleted) },
      ];
    }),
  );
}

// 0 だけの並びの ID は、ない側を表す。
function presentOid(oid: string): string | null {
  return /^0+$/.test(oid) ? null : oid;
}

/**
 * `--raw` の項目に、行の数を添え、ない側の ID を null にする。
 *
 * @param raw `parseRaw` の項目。
 * @param counts `parseNumstat` の表。git が数えなかったパスの数は null にする。
 * @returns 木の差分の項目。
 */
export function treeDiffEntries(
  raw: readonly RawEntry[],
  counts: ReadonlyMap<string, LineCounts>,
): TreeDiffEntry[] {
  return raw.map((entry) => {
    const count = counts.get(entry.path);
    return {
      ...entry,
      oldOid: presentOid(entry.oldOid),
      newOid: presentOid(entry.newOid),
      added: count === undefined ? null : count.added,
      deleted: count === undefined ? null : count.deleted,
    };
  });
}

/**
 * `git ls-tree -r -z` の出力から、シンボリックリンクだけを取り出す。
 *
 * 項目は `<mode> <type> <object>\t<path>` の形。パスには空白が入りうるので、タブで分ける。
 *
 * @param stdout git の出力。
 * @returns リンクのパスと、リンク先を書いた blob の ID。
 */
export function parseSymlinkRecords(
  stdout: string,
): { readonly path: string; readonly oid: string }[] {
  return splitNul(stdout).flatMap((record) => {
    const tab = record.indexOf("\t");
    const [mode, , oid] = TREE_HEADER.parse(record.slice(0, tab).split(" "));
    return mode === SYMLINK_MODE ? [{ path: record.slice(tab + 1), oid }] : [];
  });
}
