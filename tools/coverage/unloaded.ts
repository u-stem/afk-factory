// どのテストも読み込まない `src/` のファイルを探し、許可リストと比べる。
// カバレッジは読み込んだファイルしか測らないので、読み込まれないファイルは数字に現れないためである。
// 決まりは docs/development/testing.md の「テストが読み込まないファイル」にある。

import { join } from "node:path";

import { shouldInstrument } from "./policy";

/** 許可リストの、リポジトリ直下からのパス。 */
export const UNLOADED_LIST = "tools/coverage/unloaded-files.txt";

const DOCUMENT = "docs/development/testing.md";

// 画面の部品は、一覧でなく、規則で外す。理由は、上の文書にある。
const SCREEN_COMPONENT = /^src\/client\/.+\.tsx$/;

// 型を消すと何も残らないファイルは、テストが読み込む中身がない。
function isTypesOnly(path: string, code: string): boolean {
  const loader = path.endsWith("x") ? "tsx" : "ts";
  return new Bun.Transpiler({ loader }).transformSync(code).trim() === "";
}

/**
 * 許可リストの中身を、パスの一覧にする。
 *
 * @param text 1行に1つのパスを書いた文。空の行と、`#` で始まる行は読まない。
 */
export function parseList(text: string): string[] {
  return text
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line !== "" && !line.startsWith("#"));
}

/**
 * テストが読み込まなかったファイルを返す。
 *
 * 測らないファイル(テスト、テストの補助、`components/ui/`)と、画面の部品(`src/client/` の `.tsx`)と、型だけのファイルは数えない。
 *
 * @param root リポジトリの絶対パス。
 * @param loaded テストが読み込んだファイルの絶対パス。
 * @returns リポジトリ直下からのパス。並びは、パスの順である。
 */
export async function findUnloadedFiles(
  root: string,
  loaded: ReadonlySet<string>,
): Promise<string[]> {
  const scanned = await Array.fromAsync(
    new Bun.Glob("src/**/*").scan({ cwd: root }),
  );
  const unloaded = scanned.filter((path) => {
    const absolute = join(root, path);
    return (
      shouldInstrument(absolute, root) &&
      !SCREEN_COMPONENT.test(path) &&
      !loaded.has(absolute)
    );
  });
  const typesOnly = await Promise.all(
    unloaded.map(async (path) =>
      isTypesOnly(path, await Bun.file(join(root, path)).text()),
    ),
  );
  return unloaded.filter((_, index) => !typesOnly[index]).toSorted();
}

/**
 * 読み込まれないファイルと、許可リストを比べる。
 *
 * @param unloaded テストが読み込まなかったファイル。
 * @param listed 許可リストのパス。
 * @returns 失敗の理由。2つが同じなら空。
 */
export function compareWithList(
  unloaded: readonly string[],
  listed: readonly string[],
): string[] {
  const known = new Set(listed);
  const found = new Set(unloaded);
  const added = unloaded.filter((path) => !known.has(path));
  const stale = listed.filter((path) => !found.has(path));
  const lines = (paths: readonly string[]) =>
    paths.map((path) => `  ${path}`).join("\n");
  return [
    ...(added.length === 0
      ? []
      : [
          `No test loads these files, so their coverage is not measured. Add a test that imports each one. Only for a file that needs no test, or that a test can run only as another process, add it to ${UNLOADED_LIST} (see ${DOCUMENT}):\n${lines(added)}`,
        ]),
    ...(stale.length === 0
      ? []
      : [
          `These lines of ${UNLOADED_LIST} are out of date (a test loads the file now, it is gone, or a rule leaves it out). Remove them:\n${lines(stale)}`,
        ]),
  ];
}

/**
 * リポジトリを調べて、許可リストと比べる。
 *
 * @param root リポジトリの絶対パス。許可リストは、この下の `UNLOADED_LIST` から読む。なければ空とみなす。
 * @param loaded テストが読み込んだファイルの絶対パス。
 * @returns 失敗の理由。問題がなければ空。
 */
export async function checkUnloadedFiles(
  root: string,
  loaded: readonly string[],
): Promise<string[]> {
  const list = Bun.file(join(root, UNLOADED_LIST));
  return compareWithList(
    await findUnloadedFiles(root, new Set(loaded)),
    (await list.exists()) ? parseList(await list.text()) : [],
  );
}
