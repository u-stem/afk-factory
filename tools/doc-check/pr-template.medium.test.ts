import { describe, expect, test } from "bun:test";
import { join } from "node:path";

// PR のテンプレートの先頭のコメントは、CLAUDE.md の「プルリクエスト」の決まりを写す。
// 写した行が、元の節に同じ字下げのまま残っているかを確かめる。

const REPO_ROOT = join(import.meta.dir, "..", "..");

const template = await Bun.file(
  join(REPO_ROOT, ".github", "pull_request_template.md"),
).text();
const claudeMd = await Bun.file(join(REPO_ROOT, "CLAUDE.md")).text();

// 元を指す行は、CLAUDE.md の側にはないので、写しから除く。
const SOURCE_LINE = "- 決まりの元は、`CLAUDE.md` の「プルリクエスト」である";

function leadingComment(text: string): string {
  const match = /^<!--\n([\s\S]*?)\n-->/.exec(text);
  return match?.[1] ?? "";
}

function section(text: string, heading: string): string {
  const start = text.indexOf(`\n## ${heading}\n`);
  if (start === -1) return "";
  const rest = text.slice(start + 1);
  const end = rest.indexOf("\n## ", 1);
  return end === -1 ? rest : rest.slice(0, end);
}

const copiedLines = leadingComment(template)
  .split("\n")
  .filter((line) => line.trimStart().startsWith("- "))
  .filter((line) => line !== SOURCE_LINE);
const sourceLines = section(claudeMd, "プルリクエスト").split("\n");

describe("the rules at the top of the pull request template", () => {
  test("copy some rules and point at their source", () => {
    expect(copiedLines.length).toBeGreaterThan(0);
    expect(leadingComment(template).split("\n")).toContain(SOURCE_LINE);
  });

  test.each(copiedLines)("copy %s from CLAUDE.md", (line) => {
    expect(sourceLines).toContain(line);
  });
});
