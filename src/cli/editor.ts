import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { readFileLimited } from "@/cli/input";

/** エディタで書いた結果。 */
export type EditOutcome =
  | { readonly kind: "ok"; readonly text: string }
  | { readonly kind: "too_large" }
  /** `VISUAL` か `EDITOR` の書き方を読めない(引用符が閉じていない)。 */
  | { readonly kind: "invalid_command"; readonly variable: string }
  /** エディタを起動できない(コマンドがない)。 */
  | { readonly kind: "not_found"; readonly command: string }
  | {
      readonly kind: "failed";
      readonly command: string;
      readonly exitCode: number;
    }
  /** エディタが閉じた後に、ファイルを読めない。 */
  | { readonly kind: "unreadable" };

/** エディタの変数が、どれも書かれていないときに使うエディタ。 */
const FALLBACK_EDITOR = "vi";

/** エディタを探す環境変数。先のものを使う。git と gh と同じ順である。 */
const EDITOR_VARIABLES = ["VISUAL", "EDITOR"] as const;

/**
 * エディタのコマンドを、語に分ける。シェルは通さない。
 *
 * 空白で語を分け、単引用符の中はそのまま、二重引用符の中は `\"` と `\\` だけを解く。引用符の外の `\` は、次の1文字をそのまま残す。
 * `$` や `;`、`|` などは、ふつうの文字として語に残る。展開も、パイプも、しない。
 *
 * @param text `VISUAL` か `EDITOR` の値。例: `code --wait`。
 * @returns 語の並び。引用符が閉じていなければ undefined。
 */
export function splitCommand(text: string): string[] | undefined {
  const words: string[] = [];
  let word = "";
  // 引用符で囲んだ空の文字列(`""`)も、1つの語である。
  let started = false;
  let quote: "'" | '"' | undefined;
  for (let index = 0; index < text.length; index += 1) {
    const char = text.charAt(index);
    const next = text.charAt(index + 1);
    if (quote === "'") {
      if (char === "'") quote = undefined;
      else word += char;
    } else if (quote === '"') {
      if (char === '"') {
        quote = undefined;
      } else if (char === "\\" && (next === '"' || next === "\\")) {
        word += next;
        index += 1;
      } else {
        word += char;
      }
    } else if (/\s/.test(char)) {
      if (started) words.push(word);
      word = "";
      started = false;
    } else if (char === "'" || char === '"') {
      quote = char;
      started = true;
    } else if (char === "\\" && next !== "") {
      word += next;
      index += 1;
      started = true;
    } else {
      word += char;
      started = true;
    }
  }
  if (quote !== undefined) return undefined;
  if (started) words.push(word);
  return words;
}

/**
 * 使うエディタのコマンドを決める。
 *
 * `VISUAL`、`EDITOR` の順に、空でない最初のものを使う。どちらもなければ `vi`。
 *
 * @param env 環境変数。
 * @returns コマンドと引数か、書き方を読めなかった変数の名前。
 */
export function chooseEditor(
  env: Readonly<Record<string, string | undefined>>,
):
  | {
      readonly kind: "ok";
      readonly command: string;
      readonly args: readonly string[];
    }
  | { readonly kind: "invalid_command"; readonly variable: string } {
  for (const variable of EDITOR_VARIABLES) {
    const text = env[variable];
    if (text === undefined || text.trim() === "") continue;
    const [command, ...args] = splitCommand(text) ?? [];
    return command === undefined
      ? { kind: "invalid_command", variable }
      : { kind: "ok", command, args };
  }
  return { kind: "ok", command: FALLBACK_EDITOR, args: [] };
}

/**
 * 一時ファイルにテキストを書き、エディタで開き、閉じた後の中身を読む。
 *
 * 一時ファイルは、この利用者だけが読み書きできるフォルダ(0700)の中に、0600 で作る。終わったら、失敗したときも、フォルダごと消す。
 * エディタは、端末をそのまま使う。コマンドは、シェルを通さずに起動し、ファイルのパスを最後の引数に渡す。
 *
 * @param initial エディタに最初に出すテキスト。
 * @param maxBytes 読んでよい最大のバイト数。超えたら読み切らずに止める。
 * @param env 環境変数。エディタを探すのと、エディタに渡すのに使う。
 * @returns 書いた結果。
 */
export async function editInEditor(
  initial: string,
  maxBytes: number,
  env: Readonly<Record<string, string | undefined>>,
): Promise<EditOutcome> {
  const chosen = chooseEditor(env);
  if (chosen.kind === "invalid_command") return chosen;
  const { command, args } = chosen;
  const directory = await mkdtemp(join(tmpdir(), "afkctl-"));
  try {
    const path = join(directory, "description.md");
    await writeFile(path, initial, { mode: 0o600, flag: "wx" });
    let exitCode: number;
    try {
      const child = Bun.spawn([command, ...args, path], {
        env,
        stdin: "inherit",
        stdout: "inherit",
        stderr: "inherit",
      });
      exitCode = await child.exited;
    } catch {
      // コマンドがない(PATH にない)ときは、起動の時点で投げられる。
      return { kind: "not_found", command };
    }
    if (exitCode !== 0) return { kind: "failed", command, exitCode };
    const read = await readFileLimited(path, maxBytes);
    return read.kind === "ok" || read.kind === "too_large"
      ? read
      : { kind: "unreadable" };
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}
