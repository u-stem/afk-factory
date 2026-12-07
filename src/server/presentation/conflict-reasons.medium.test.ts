import { describe, expect, test } from "bun:test";
import { join } from "node:path";

import { CONFLICT_REASONS } from "@/server/presentation/conflict-reasons";

// 409 の `reason` の名前の一覧は、docs/development/entries.md の「409 の本文」にある。
// コードの一覧(`CONFLICT_REASONS`)と、文書の一覧が、食い違わないことを確かめる。
// 名前の変更は、ユースケースの結果の型から、API と MCP の入口の型検査が拾う。ここは、文書の追従を守る。

const ENTRIES = join(
  import.meta.dir,
  "..",
  "..",
  "..",
  "docs/development/entries.md",
);
const SECTION = "## 409 の本文";

// 見出しの下の、`- `名前`:` の行の名前。次の見出しまでを読む。
async function documentedReasons(): Promise<string[]> {
  const text = await Bun.file(ENTRIES).text();
  const start = text.indexOf(`\n${SECTION}\n`);
  if (start === -1) throw new Error(`entries.md has no section ${SECTION}`);
  const rest = text.slice(start + SECTION.length + 2);
  const end = rest.search(/\n## /);
  const body = end === -1 ? rest : rest.slice(0, end);
  return [...body.matchAll(/^ {2}- `([a-z_]+)`:/gm)].map(
    (match) => match[1] ?? "",
  );
}

describe("the reasons of a 409", () => {
  test("are the ones that docs/development/entries.md lists", async () => {
    expect((await documentedReasons()).toSorted()).toEqual(
      [...CONFLICT_REASONS].toSorted(),
    );
  });

  test("have no name twice", () => {
    expect(new Set(CONFLICT_REASONS).size).toBe(CONFLICT_REASONS.length);
  });
});
