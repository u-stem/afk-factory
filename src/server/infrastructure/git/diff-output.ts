import { z } from "zod";

import type { TreeDiffEntry } from "@/server/application/ports/git-workspace";
import type { TreeChange } from "@/server/domain/ci-files";
import type { FileChange } from "@/server/domain/review-flags";

/** `git diff --raw` の1件。オブジェクトの ID は、ない側が 0 だけの並びになる。 */
export type RawEntry = TreeChange & {
  readonly oldOid: string;
  readonly newOid: string;
};

/** 足した行と消した行の数。git が数えなかった(バイナリの)側は null。 */
type LineCounts = {
  readonly added: number | null;
  readonly deleted: number | null;
};

const MODE = /^[0-7]{6}$/;
const OID = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;

// `--raw` の項目の頭。`:` で始まり、前の mode、後の mode、前の ID、後の ID、変わり方の5つが空白で並ぶ。
// 形が違えば、例外を投げる。git の思わぬ出力を、黙って読み違えないため。
const RAW_HEADER =
  /^:([0-7]{6}) ([0-7]{6}) ([0-9a-f]{40}|[0-9a-f]{64}) ([0-9a-f]{40}|[0-9a-f]{64}) ([ACDMRTUXB])$/;

// `RAW_HEADER` の5つの欄。
const RAW_FIELDS = z.tuple([
  z.string(),
  z.string(),
  z.string(),
  z.string(),
  z.string(),
]);

// `--numstat -z` の1件。足した数、消した数(バイナリは `-`)、パス(タブを含みうるので、残りをつなぐ)。
const COUNT = z.string().regex(/^(?:\d+|-)$/);
const NUMSTAT_FIELDS = z.tuple([COUNT, COUNT], z.string());

// `ls-tree` の項目の頭。mode、種類、ID の3つ。
const TREE_HEADER = z.tuple([
  z.string().regex(MODE),
  z.string(),
  z.string().regex(OID),
]);

// `--batch-check` の1行。ID、種類、大きさの3つ。
const BATCH_CHECK_LINE = z.tuple([
  z.string().regex(OID),
  z.literal("blob"),
  z.string().regex(/^\d+$/),
]);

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
    const match = RAW_HEADER.exec(header);
    if (match === null) {
      throw new Error(`unexpected git diff --raw header: ${header}`);
    }
    const [oldMode, newMode, oldOid, newOid, letter] = RAW_FIELDS.parse(
      match.slice(1),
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
 * `git diff --numstat -z` の出力を、パスから行の数への表にする。
 *
 * 名前の変更を追わないので、各項目は `<足した>\t<消した>\t<パス>` の1つの欄である。
 * バイナリのファイルは `-\t-` と出る。属性や中身の NUL によるもので、`--text` でも変わらない。その数は null にする。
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
        { added: parseCount(added), deleted: parseCount(deleted) },
      ];
    }),
  );
}

function parseCount(field: string): number | null {
  return field === "-" ? null : Number(field);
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
      added: count?.added ?? null,
      deleted: count?.deleted ?? null,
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

/**
 * `git cat-file --batch-check` の出力から、オブジェクトの ID ごとの大きさを読む。
 *
 * 各行は `<ID> <種類> <大きさ>` の形。ないオブジェクトは `<ID> missing` になり、例外にする。
 *
 * @param stdout git の出力。
 * @returns ID から大きさ(バイト)への表。
 */
export function parseBatchCheck(stdout: string): ReadonlyMap<string, number> {
  const sizes = new Map<string, number>();
  for (const line of stdout.split("\n")) {
    if (line === "") continue;
    const fields = BATCH_CHECK_LINE.parse(line.split(" "));
    sizes.set(fields[0], Number(fields[2]));
  }
  return sizes;
}

/**
 * `git cat-file --batch` の出力から、blob の中身を読む。
 *
 * 各項目は `<ID> blob <大きさ>` の行、その大きさのバイト数の中身、改行の順に並ぶ。
 * 中身の長さは文字ではなくバイトで数えるため、出力を UTF-8 に戻して切り出す。
 * 順序と大きさが、頼んだものと合わなければ、例外を投げる。
 *
 * @param stdout git の出力。
 * @param requested 頼んだ ID と、その大きさ(バイト)。出力と同じ順。
 * @returns ID から中身への表。
 */
export function parseBatch(
  stdout: string,
  requested: readonly (readonly [string, number])[],
): ReadonlyMap<string, string> {
  const bytes = Buffer.from(stdout);
  const contents = new Map<string, string>();
  let position = 0;
  for (const [oid, size] of requested) {
    const header = `${oid} blob ${size}\n`;
    const start = position + header.length;
    if (bytes.toString("utf8", position, start) !== header) {
      throw new Error(`unexpected git cat-file --batch header for ${oid}`);
    }
    contents.set(oid, bytes.toString("utf8", start, start + size));
    position = start + size + 1;
  }
  return contents;
}
