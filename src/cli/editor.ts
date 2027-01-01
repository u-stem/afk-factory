import { rmSync } from "node:fs";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { readFileLimited } from "@/cli/input";
import { COMMAND_NAME } from "@/shared/app-name";

/** エディタで書いた結果。 */
export type EditOutcome =
  | { readonly kind: "ok"; readonly text: string }
  /** 書いた文が、上限より大きい。`path` は、消さずに残したファイルの絶対パス。 */
  | { readonly kind: "too_large"; readonly path: string }
  /** `VISUAL` か `EDITOR` の書き方を読めない(引用符が閉じていない)。 */
  | { readonly kind: "invalid_command"; readonly variable: string }
  /** エディタを起動できない(コマンドがない)。 */
  | { readonly kind: "not_found"; readonly command: string }
  | {
      readonly kind: "failed";
      readonly command: string;
      readonly exitCode: number;
    }
  /**
   * エディタが、すぐ(`QUICK_RETURN_MS` より前に)0 で終わり、ファイルも変わっていない。
   * ウィンドウを閉じるまで戻らない指定(`code --wait`)がなく、開いただけで戻ったことが多い。
   */
  | { readonly kind: "returned_early"; readonly command: string }
  /** エディタが閉じた後に、ファイルを読めない。 */
  | { readonly kind: "unreadable" };

/**
 * エディタがこれより短い間に、0 で終わり、ファイルも変えなかったときは、開いただけで戻ったと見なす(ミリ秒)。
 * 人が開いて、何も直さずに閉じるのは、これより長くかかる。
 */
export const QUICK_RETURN_MS = 500;

/** エディタを動かすときの、時計と終わり方。テストが差し替える。 */
export type EditorRuntime = {
  /** 経った時間を測る時計(ミリ秒)。 */
  readonly now: () => number;
  /** プロセスを終える。 */
  readonly exit: (code: number) => void;
};

const PROCESS_RUNTIME: EditorRuntime = {
  now: () => performance.now(),
  exit: process.exit.bind(process),
};

// エディタが端末を使っている間、親が無視するシグナル。git と同じく、Ctrl-C と Ctrl-\ は、端末を使っているエディタが受ける。
const IGNORED_SIGNALS = ["SIGINT", "SIGQUIT"] as const;

// 親が受けたら、一時フォルダを消して終えるシグナルと、その番号。終了コードは 128 + 番号である。
const TERMINATING_SIGNALS = [
  ["SIGHUP", 1],
  ["SIGTERM", 15],
] as const;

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
 * 書いた文が上限より大きいときだけは、文が失われないように、消さずに残す。
 * エディタは、端末をそのまま使う。コマンドは、シェルを通さずに起動し、ファイルのパスを最後の引数に渡す。
 *
 * エディタが動いている間、`SIGINT` と `SIGQUIT` は無視する。Ctrl-C は、端末を使っているエディタが受ける(git と同じ)。
 * `SIGTERM` と `SIGHUP` を受けたら、エディタに同じシグナルを送り、一時フォルダを消して、128 + 番号で終える。
 * 一時フォルダが残るのは、`SIGKILL` や電源断など、処理を挟めずに CLI が終えられたときだけである。
 * `SIGINT` と `SIGQUIT` を受けたエディタが終わらないときは、エディタが戻るまで待つので、フォルダは残るのではなく、まだ使われている。
 *
 * エディタが `QUICK_RETURN_MS` より前に 0 で終わり、ファイルも変わっていなければ、開いただけで戻ったと見なして、`returned_early` を返す。
 *
 * @param initial エディタに最初に出すテキスト。
 * @param maxBytes 読んでよい最大のバイト数。超えたら読み切らずに止める。
 * @param env 環境変数。エディタを探すのと、エディタに渡すのに使う。
 * @param runtime 時計と、プロセスの終え方。
 * @returns 書いた結果。
 */
export async function editInEditor(
  initial: string,
  maxBytes: number,
  env: Readonly<Record<string, string | undefined>>,
  runtime: EditorRuntime = PROCESS_RUNTIME,
): Promise<EditOutcome> {
  const chosen = chooseEditor(env);
  if (chosen.kind === "invalid_command") return chosen;
  const { command, args } = chosen;
  const directory = await mkdtemp(join(tmpdir(), `${COMMAND_NAME}-`));
  let child: Bun.Subprocess | undefined;
  let keeps = false;
  const ignore = () => {};
  const terminators = TERMINATING_SIGNALS.map(([signal, number]) => {
    const handler = () => {
      child?.kill(signal);
      rmSync(directory, { recursive: true, force: true });
      runtime.exit(128 + number);
    };
    return [signal, handler] as const;
  });
  for (const signal of IGNORED_SIGNALS) process.on(signal, ignore);
  for (const [signal, handler] of terminators) process.on(signal, handler);
  try {
    const path = join(directory, "description.md");
    await writeFile(path, initial, { mode: 0o600, flag: "wx" });
    let exitCode: number;
    const startedAt = runtime.now();
    try {
      child = Bun.spawn([command, ...args, path], {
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
    const elapsed = runtime.now() - startedAt;
    if (exitCode !== 0) return { kind: "failed", command, exitCode };
    // 先頭の BOM を外すと、何も直さずに閉じても、最初の文字列と違って見える。外さずに読む。
    const read = await readFileLimited(path, maxBytes, { keepBom: true });
    if (read.kind === "too_large") {
      keeps = true;
      return { kind: "too_large", path };
    }
    if (read.kind !== "ok") return { kind: "unreadable" };
    return elapsed < QUICK_RETURN_MS && read.text === initial
      ? { kind: "returned_early", command }
      : read;
  } finally {
    for (const signal of IGNORED_SIGNALS) process.off(signal, ignore);
    for (const [signal, handler] of terminators) process.off(signal, handler);
    if (!keeps) await rm(directory, { recursive: true, force: true });
  }
}

/**
 * エディタで書いた文を、送れなかったときに、後から読めるファイルに残す。
 *
 * この利用者だけが読み書きできるフォルダ(0700)の中に、0600 で作る。CLI は、残したファイルを消さない。
 *
 * @param text 残す文。
 * @param parent フォルダを作る場所の絶対パス。
 * @returns 残したファイルの絶対パス。書けなければ undefined。
 */
export async function keepText(
  text: string,
  parent: string,
): Promise<string | undefined> {
  try {
    const directory = await mkdtemp(join(parent, `${COMMAND_NAME}-kept-`));
    const path = join(directory, "description.md");
    await writeFile(path, text, { mode: 0o600, flag: "wx" });
    return path;
  } catch {
    return undefined;
  }
}
