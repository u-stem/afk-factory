import { describe, expect, test } from "bun:test";
import { join } from "node:path";

import { fileMentions, sectionHeadings } from "./scope";

// docs/development/dependency-rules.md が、層と依存の規則だけを持つことを確かめる。
// 見出しと、名指すファイルの一覧を、ここに固定する。増やすときは、同じ PR でこの一覧も直す。
// 決まりと直し方は docs/development/testing.md の「文書の範囲」にある。

const REPO_ROOT = join(import.meta.dir, "..", "..");

const DOCUMENT = "docs/development/dependency-rules.md";

// 失敗したときに、書く場所の決め方を示す。行き先の一覧は docs/README.md の「SSOT の一覧」にある。
const HOW_TO_FIX = `${DOCUMENT} holds only layering and dependency rules. Put the fact in its SSOT (see "SSOT の一覧" in docs/README.md). If it really is a layering or dependency rule, add it to the matching list in tools/doc-check/scope.medium.test.ts in the same PR.`;

// 文書の見出し(`##` と `###`)を、文書の順に固定する。
const HEADINGS = [
  "## 全体",
  "## 道具で強制する規則",
  "### サーバーの依存",
  "### サーバーで禁止する global",
  "### フロントエンドの依存",
  "### 共有の依存",
  "### CLI の依存",
  "### サーバーとフロントエンドの境界",
  "### 外部パッケージ",
  "### ファイルの置き場所",
  "### import とテスト",
  "### 規則の抜け道をふさぐ規則",
  "## 設計の指針",
  "### サーバー",
  "### フロントエンド",
  "### 共通",
  "## 強制の仕組み",
  "### 構造のテスト（src/architecture.medium.test.ts）",
  "## 規則を変えるとき",
];

// 文書が名指してよいファイル。どれも、層の規則か、規則を強制する道具の一部である。
// 1つのファイルだけに関わる事実は、そのコードの横のコメントに書く。
const FILES = [
  // 規則を強制する4つの道具。「規則を変えるとき」が、同じ PR で揃えるものとして挙げる。
  ".dependency-cruiser.cjs",
  ".oxlintrc.json",
  "knip.json",
  "knip.production.json",
  "src/architecture.medium.test.ts",
  // 組み立ての起点。サーバーの依存の表で、4つの層すべてを import できる唯一のファイルとして挙げる。
  "server/main.ts",
  // フロントエンドの依存の表で、起点と、起点が読むファイルの import の規則に挙げる。
  "client/main.tsx",
  "client/index.html",
  "client/index.css",
  // 「外部パッケージ」の定義が、`dependencies` の置き場として挙げる。
  "package.json",
  // 検査の実行のされ方を変えるときに、規則と一緒に揃えるものとして挙げる。
  "lefthook.yml",
  ".github/workflows/ci.yml",
];

const text = await Bun.file(join(REPO_ROOT, DOCUMENT)).text();

describe("the layering and dependency rules document", () => {
  test("has headings", () => {
    expect(sectionHeadings(text).length).toBeGreaterThan(0);
  });

  test("has only the pinned headings, in order", () => {
    expect(sectionHeadings(text), HOW_TO_FIX).toEqual(HEADINGS);
  });

  test("names files", () => {
    expect(fileMentions(text).length).toBeGreaterThan(0);
  });

  test("names only the pinned files", () => {
    expect(
      [...fileMentions(text)].sort(),
      `${HOW_TO_FIX} A fact about one file belongs in a comment next to that file.`,
    ).toEqual([...FILES].sort());
  });
});
