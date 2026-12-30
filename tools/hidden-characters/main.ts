/**
 * 描いても見えない文字を、リポジトリのファイルから探す検査。`bun run check`、CI、コミットの前のフックが流す。
 *
 * 見えない文字の並びにコードを隠し、実行する手口(GlassWorm)と、文字の向きを変えて、見た目と違うコードにする手口(Trojan Source)を防ぐ。
 * 除外の一覧は持たない。要る文字は、エスケープで書けるため。
 */

import { lstatSync } from "node:fs";
import { extname, join } from "node:path";

import {
  hiddenCharacterMark,
  hiddenCharacterRuns,
  showHiddenCharacters,
} from "@/server/domain/hidden-characters";

// 読まないファイルの拡張子。バイナリの種類を足したら、ここにも足す。
// 中身では見分けない。git のように NUL の有無で決めると、コードに NUL を1つ入れるだけで、検査を抜けられるため。
const BINARY_EXTENSIONS: ReadonlySet<string> = new Set([".png", ".webm"]);

// 1つのファイルで、場所を出す数。上の一覧にない種類のバイナリを足すと、何万か所も見つかるため。
const PLACES_LISTED_MAX = 5;

// まだ `git add` していないファイルも含める。コミットの前に、手元で気づけるようにするため。
function repositoryFiles(root: string): string[] {
  const { exitCode, stdout, stderr } = Bun.spawnSync(
    ["git", "ls-files", "-z", "--cached", "--others", "--exclude-standard"],
    { cwd: root },
  );
  if (exitCode !== 0) {
    throw new Error(`git ls-files failed: ${stderr.toString()}`);
  }
  return stdout.toString().split("\0").filter(Boolean);
}

async function problemsOf(root: string, path: string): Promise<string[]> {
  const name = showHiddenCharacters(path);
  const problems = name.count > 0 ? [`${name.text}: the name of the file`] : [];
  if (BINARY_EXTENSIONS.has(extname(path))) return problems;
  const file = join(root, path);
  // 消したファイルと、シンボリックリンクは読まない。リンクの先は、リポジトリの中なら、それ自体を読む。
  if (lstatSync(file, { throwIfNoEntry: false })?.isFile() !== true) {
    return problems;
  }
  const bytes = await Bun.file(file).bytes();
  // 既定では、先頭の BOM が黙って除かれ、見つけられない。
  const text = new TextDecoder("utf-8", { ignoreBOM: true }).decode(bytes);
  const runs = hiddenCharacterRuns(text);
  for (const run of runs.slice(0, PLACES_LISTED_MAX)) {
    const line = text.slice(0, run.index).split("\n").length;
    problems.push(`${name.text}:${line}: ${hiddenCharacterMark(run.text)}`);
  }
  if (runs.length > PLACES_LISTED_MAX) {
    problems.push(
      `${name.text}: ${runs.length - PLACES_LISTED_MAX} more places`,
    );
  }
  return problems;
}

const root = process.cwd();
const problems: string[] = [];
for (const path of new Set(repositoryFiles(root))) {
  problems.push(...(await problemsOf(root, path)));
}
if (problems.length > 0) {
  console.error(
    [
      ...problems,
      "",
      "These characters are not shown when the file is displayed, so they can hide code from the people who review it.",
      "Remove them. If a string or a pattern needs one, write it as an escape, such as \\u200b. Emoji may hold the joiners and selectors they are made of.",
    ].join("\n"),
  );
  process.exitCode = 1;
}
