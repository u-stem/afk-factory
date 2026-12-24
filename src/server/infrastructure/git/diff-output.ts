import { z } from "zod";

import type { TreeDiffEntry } from "@/server/application/ports/git-workspace";
import type { SymlinkEntry, TreeChange } from "@/server/domain/ci-files";
import type { NameUse } from "@/server/domain/name-uses";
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

const SYMLINK_MODE = "120000";

// 普通のファイルの mode。
const REGULAR_MODES: ReadonlySet<string> = new Set(["100644", "100755"]);

// `cat-file --batch-check` の1行。ID、種類、大きさの3つ。種類は blob だけを受ける。
// ない ID は `<ID> missing` の行になり、形が違うので例外になる。
const BLOB_SIZE_FIELDS = z.tuple([
  z.string().regex(OID),
  z.literal("blob"),
  z.string().regex(/^\d+$/),
]);

/**
 * NUL で区切られた出力を、空の要素を除いて分ける。
 *
 * @param stdout git の `-z` の出力。
 * @returns 区切った欄。
 */
export function splitNul(stdout: string): string[] {
  return stdout.split("\0").filter((part) => part !== "");
}

// `git grep -n -z -o` の出力の1件。`<コミット>:<パス>`、行、当たった文が、NUL で分かれる。パスは、改行を含むことがある。
const GREP_MATCH = /([^\0]*)\0(\d+)\0([^\0\n]*)\n/g;
const GREP_PARTS = z.tuple([z.string(), z.coerce.number(), z.string()]);

/**
 * `git grep -n -z -o <コミット>` の出力を、名前を使っている場所の並びにする。
 *
 * 同じ行で同じ名前を2回使っても、1か所と数える。
 *
 * @param stdout git の出力。
 * @param commit 探したコミットの SHA。パスの前に付いている。
 * @returns 使っている場所。出力の順。
 */
export function parseNameUses(
  stdout: string,
  commit: string,
): readonly NameUse[] {
  const uses = new Map<string, NameUse>();
  for (const match of stdout.matchAll(GREP_MATCH)) {
    const [place, line, name] = GREP_PARTS.parse(match.slice(1));
    uses.set(match[0], { name, path: place.slice(commit.length + 1), line });
  }
  return [...uses.values()];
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
 * バイナリのファイルは `-\t-` と出る。属性、中身の NUL、`core.bigFileThreshold` によるもので、`--text` でも変わらない。その数は null にする。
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
 * @returns リンクのパス。
 */
export function parseSymlinkRecords(stdout: string): SymlinkEntry[] {
  return splitNul(stdout).flatMap((record) => {
    const tab = record.indexOf("\t");
    const [mode] = TREE_HEADER.parse(record.slice(0, tab).split(" "));
    return mode === SYMLINK_MODE ? [{ path: record.slice(tab + 1) }] : [];
  });
}

/**
 * `git ls-tree -z <commit> -- <path>` の出力から、そのパスの項目を取り出す。
 *
 * 項目は `<mode> <type> <object>\t<path>` の形。パスには空白が入りうるので、タブで分ける。
 * 普通のファイルは、種類が blob で、mode が 100644 か 100755 のもの。リンク、サブモジュール、フォルダは、普通のファイルではない。
 *
 * @param stdout git の出力。
 * @param path 探すパス。
 * @returns 項目の ID と、普通のファイルか。出力にそのパスがなければ undefined。
 */
export function parseTreeFileEntry(
  stdout: string,
  path: string,
): { readonly oid: string; readonly regular: boolean } | undefined {
  for (const record of splitNul(stdout)) {
    const tab = record.indexOf("\t");
    if (record.slice(tab + 1) !== path) continue;
    const [mode, type, oid] = TREE_HEADER.parse(
      record.slice(0, tab).split(" "),
    );
    return { oid, regular: type === "blob" && REGULAR_MODES.has(mode) };
  }
  return undefined;
}

/**
 * `cat-file --batch-check` の標準入力を作る。1行に1つの ID を置く。
 *
 * 16進の ID だけを受ける。ID は改行も空白も含まないので、改行で区切っても読み違えない。
 *
 * @param oids blob の ID。
 * @returns 標準入力に渡す文字列。16進の ID でないものがあれば、例外を投げる。
 */
export function batchCheckInput(oids: readonly string[]): string {
  return oids.map((oid) => `${z.string().regex(OID).parse(oid)}\n`).join("");
}

/**
 * `cat-file --batch-check='%(objectname) %(objecttype) %(objectsize)'` の出力を、ID から大きさへの表にする。
 *
 * @param stdout git の出力。1行に1つのオブジェクト。
 * @returns ID から大きさ（バイト）への表。blob でない行か、ない ID の行があれば、例外を投げる。
 */
export function parseBlobSizes(stdout: string): ReadonlyMap<string, number> {
  return new Map(
    stdout
      .split("\n")
      .filter((line) => line !== "")
      .map((line) => {
        const [oid, , size] = BLOB_SIZE_FIELDS.parse(line.split(" "));
        return [oid, Number(size)];
      }),
  );
}
