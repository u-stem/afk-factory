import { z } from "zod";

import type {
  MergeConflict,
  MergeConflictKind,
} from "@/server/domain/merge-conflict";

/**
 * `git merge-tree --write-tree -z` の出力を読んだ結果。
 *
 * - `clean`: 衝突なしで合わさった。`tree` は、合わさった木
 * - `conflicts`: 衝突があり、すべてが解消させられる種類(`SUPPORTED_CONFLICT_KINDS`)。`tree` は、衝突の印を含む木
 * - `unsupported`: 解消させられない衝突を含むか、出力を読めなかった。`reasons` は、理由の短い名前
 *
 * `reasons` に、パスは入れない。パスはリポジトリが決める文で、git の種類の名前と、このファイルの固定の文だけを入れる。
 */
export type MergeTreeOutput =
  | { readonly kind: "clean"; readonly tree: string }
  | {
      readonly kind: "conflicts";
      readonly tree: string;
      readonly conflicts: readonly MergeConflict[];
    }
  | { readonly kind: "unsupported"; readonly reasons: readonly string[] };

// git 2.56 が出す、衝突の種類の名前。解消させられる4つだけを持つ。
// ここにない `CONFLICT (...)` は、バイナリ(`binary`)、ディレクトリとファイル(`file/directory`)、
// 種類の違い(`distinct modes`)、ディレクトリの名前の変更(`directory rename suggested` など)、
// サブモジュール(`submodule ...`)を含め、すべて断る。git が新しい名前を足したときも、断る側に倒れる。
// テキストの衝突の `CONFLICT (contents)` は、バイナリでも付く。バイナリは、別の `CONFLICT (binary)` が断る。
const CONFLICT_KINDS: ReadonlyMap<string, MergeConflictKind> = new Map([
  ["CONFLICT (contents)", "content"],
  ["CONFLICT (modify/delete)", "modify/delete"],
  ["CONFLICT (rename/delete)", "rename/delete"],
  ["CONFLICT (rename/rename)", "rename/rename"],
]);

// 衝突でない、知らせだけの種類の名前。ほかの `CONFLICT` でない名前は、知らないものとして断る。
const INFORMATIONAL_TYPES: readonly string[] = ["Auto-merging"];

// 解消させられるファイルの mode。通常のファイルと、実行できるファイルだけ。
// シンボリックリンク(120000)とサブモジュール(160000)は、断る。
const SUPPORTED_MODES: readonly string[] = ["100644", "100755"];

const UNREADABLE = "unreadable output of git merge-tree";

// 理由に使う名前の、長さの上限。
const REASON_MAX_LENGTH = 80;

const OID = z.string().regex(/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/);

// 衝突したファイルの1件。`<mode> <ID> <ステージ>\t<パス>`。パスは改行を含みうる。
const FILE_ENTRY = /^[0-7]{6} (?:[0-9a-f]{40}|[0-9a-f]{64}) [123]\t[\s\S]+$/;

// 1つのメッセージが結ぶパスの数。1以上の整数。
const PATH_COUNT = z.string().regex(/^[1-9]\d*$/);

// 衝突したファイルの1件の頭にある、mode の桁数。
const MODE_LENGTH = 6;

type FileEntry = { readonly mode: string; readonly path: string };

type Message = { readonly type: string; readonly paths: readonly string[] };

// 理由に入れる前に、git の名前から、制御文字を除いて、長さを切る。
function reasonOf(name: string): string {
  return name.replace(/[^\x20-\x7e]/g, "?").slice(0, REASON_MAX_LENGTH);
}

// 衝突したファイルの一覧を、空の1件(一覧とメッセージの区切り)まで読む。区切りがなければ、読めない。
function readEntries(
  fields: readonly string[],
  from: number,
): { readonly entries: FileEntry[]; readonly next: number } | undefined {
  const entries: FileEntry[] = [];
  let index = from;
  for (;;) {
    const field = fields[index];
    if (field === undefined) return undefined;
    index += 1;
    if (field === "") return { entries, next: index };
    if (!FILE_ENTRY.test(field)) return undefined;
    entries.push({
      mode: field.slice(0, MODE_LENGTH),
      path: field.slice(field.indexOf("\t") + 1),
    });
  }
}

// メッセージを、最後まで読む。1件は、パスの数、そのパス、種類の名前、文の並び。読めなければ undefined。
function readMessages(
  fields: readonly string[],
  from: number,
): Message[] | undefined {
  const messages: Message[] = [];
  let index = from;
  while (index < fields.length) {
    const count = PATH_COUNT.safeParse(fields[index]);
    if (!count.success) return undefined;
    const paths = fields.slice(index + 1, index + 1 + Number(count.data));
    const type = fields[index + 1 + paths.length];
    const text = fields[index + 2 + paths.length];
    if (type === undefined || text === undefined) return undefined;
    messages.push({ type, paths });
    index += 3 + paths.length;
  }
  return messages;
}

// 衝突として使えないものの理由を、決まった順に集める。順は、メッセージの種類、mode、パスの結び。
function reasonsFor(
  entries: readonly FileEntry[],
  messages: readonly Message[],
): string[] {
  const reasons = new Set<string>();
  for (const { type } of messages) {
    if (CONFLICT_KINDS.has(type) || INFORMATIONAL_TYPES.includes(type))
      continue;
    reasons.add(reasonOf(type));
  }
  for (const { mode } of entries) {
    if (!SUPPORTED_MODES.includes(mode)) reasons.add(`file mode ${mode}`);
  }
  const modes = new Map<string, Set<string>>();
  for (const { mode, path } of entries) {
    modes.set(path, (modes.get(path) ?? new Set()).add(mode));
  }
  if ([...modes.values()].some((set) => set.size > 1)) {
    reasons.add("different file modes in one path");
  }
  const named = new Set(messages.flatMap(({ paths }) => paths));
  if (entries.some(({ path }) => !named.has(path))) {
    reasons.add("a conflicted path without a message");
  }
  return [...reasons];
}

/**
 * `git merge-tree --write-tree -z` の出力を読む。
 *
 * 出力は NUL で区切られ、木の ID、衝突したファイルの一覧、空の1件、メッセージの並び、の順である。
 * 衝突のないマージは、木の ID だけを出す。
 * 形が違うとき、衝突の種類が解消させられないものか知らないものか、mode が通常のファイルでないとき、
 * 衝突したパスにメッセージがないときは、`unsupported` にする。例外は投げない。解消を断る理由として、呼ぶ側が読む。
 * メッセージの文は読まない。種類の名前だけで決める。文は、言語と版で変わるため。
 *
 * @param stdout `git merge-tree --write-tree -z <head> <target>` の標準出力。
 * @param clean git が 0 で終わったか。0 なら衝突なし、1 なら衝突あり。
 * @returns 読んだ結果。
 */
export function parseMergeTreeOutput(
  stdout: string,
  clean: boolean,
): MergeTreeOutput {
  const unreadable: MergeTreeOutput = {
    kind: "unsupported",
    reasons: [UNREADABLE],
  };
  const fields = stdout.split("\0");
  // 出力は、最後の欄も NUL で終わる。
  if (fields.pop() !== "") return unreadable;
  const tree = OID.safeParse(fields[0]);
  if (!tree.success) return unreadable;
  if (clean) {
    return fields.length === 1
      ? { kind: "clean", tree: tree.data }
      : unreadable;
  }
  const listed = readEntries(fields, 1);
  if (listed === undefined) return unreadable;
  const messages = readMessages(fields, listed.next);
  if (messages === undefined || messages.length === 0) return unreadable;
  const reasons = reasonsFor(listed.entries, messages);
  if (reasons.length > 0) return { kind: "unsupported", reasons };
  return {
    kind: "conflicts",
    tree: tree.data,
    conflicts: messages.flatMap(({ type, paths }) => {
      const kind = CONFLICT_KINDS.get(type);
      return kind === undefined ? [] : [{ kind, paths }];
    }),
  };
}
