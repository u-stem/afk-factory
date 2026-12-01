import { describe, expect, test } from "bun:test";

const ARCHITECTURE_RULES = [
  "no-restricted-globals",
  "no-relative-parent-imports",
];

const THIS_FILE = "architecture.test.ts";

// oxlint と eslint の抑止コメントに一致する。
// `rules` のグループには、規則の名前と、その後ろの理由（`--` 以降）が入る。
const DISABLE_DIRECTIVE =
  /(?:oxlint|eslint)-disable(?:-next-line|-line)?(?<rules>[^\n*]*)/g;

function disablesArchitectureRule(source: string): boolean {
  for (const match of source.matchAll(DISABLE_DIRECTIVE)) {
    const rulesAndReason = match.groups?.["rules"] ?? "";
    const rules = (rulesAndReason.split("--")[0] ?? "").trim();
    // 規則の名前が無い抑止は、すべての規則を外す。
    if (rules === "") return true;
    if (ARCHITECTURE_RULES.some((rule) => rules.includes(rule))) return true;
  }
  return false;
}

function listSourceFiles(): string[] {
  const glob = new Bun.Glob("**/*.{ts,tsx,mts,cts}");
  return Array.from(glob.scanSync({ cwd: import.meta.dir, dot: true }));
}

// oxlint と eslint の設定ファイルと ignore ファイルの名前に、パスの最後の要素で一致する。
const LINT_CONFIG_NAME =
  /^(?:\.oxlintrc\.jsonc?|oxlint\.config\.[cm]?[jt]s|\.eslintignore)$/;

function isLintConfigFile(path: string): boolean {
  return LINT_CONFIG_NAME.test(path.split("/").pop() ?? "");
}

// lint の設定は、リポジトリ直下の .oxlintrc.json だけに置く。
// oxlint は設定ファイルを自動で探すので、入れ子の設定や .eslintignore があると、
// 層の規則が黙って外れてしまう。
function listLintConfigFiles(): string[] {
  const result = Bun.spawnSync(
    ["git", "ls-files", "--cached", "--others", "--exclude-standard"],
    { cwd: `${import.meta.dir}/..` },
  );
  return result.stdout.toString().split("\n").filter(isLintConfigFile).sort();
}

describe("disablesArchitectureRule", () => {
  test("detects a next-line disable of no-restricted-globals", () => {
    expect(
      disablesArchitectureRule(
        "// oxlint-disable-next-line no-restricted-globals -- reason",
      ),
    ).toBe(true);
  });

  test("detects a blanket block disable", () => {
    expect(disablesArchitectureRule("/* oxlint-disable */")).toBe(true);
  });

  test("detects an eslint-style disable of the relative import rule", () => {
    expect(
      disablesArchitectureRule(
        "// eslint-disable-line import/no-relative-parent-imports",
      ),
    ).toBe(true);
  });

  test("treats a directive with only a reason as a blanket disable", () => {
    expect(
      disablesArchitectureRule("// oxlint-disable-next-line -- reason"),
    ).toBe(true);
  });

  test("detects an architecture rule inside a comma-separated list", () => {
    expect(
      disablesArchitectureRule(
        "// oxlint-disable-next-line eqeqeq, no-restricted-globals -- reason",
      ),
    ).toBe(true);
  });

  test("ignores a disable of an unrelated rule", () => {
    expect(
      disablesArchitectureRule(
        "// oxlint-disable-next-line typescript/consistent-type-assertions -- reason",
      ),
    ).toBe(false);
  });

  test("ignores a rule name that appears only in the reason", () => {
    expect(
      disablesArchitectureRule(
        "// oxlint-disable-next-line eqeqeq -- unrelated to no-restricted-globals",
      ),
    ).toBe(false);
  });
});

describe("isLintConfigFile", () => {
  test("detects a nested .oxlintrc.jsonc", () => {
    expect(isLintConfigFile("src/server/.oxlintrc.jsonc")).toBe(true);
  });

  test("detects an oxlint.config.ts file", () => {
    expect(isLintConfigFile("src/x/oxlint.config.ts")).toBe(true);
  });

  test("detects an .eslintignore file", () => {
    expect(isLintConfigFile(".eslintignore")).toBe(true);
  });

  test("ignores an ordinary source file", () => {
    expect(isLintConfigFile("src/x/config.ts")).toBe(false);
  });
});

describe("repository", () => {
  test("lint settings live only in the root .oxlintrc.json", () => {
    expect(listLintConfigFiles()).toEqual([".oxlintrc.json"]);
  });

  test("no source file disables an architecture rule", async () => {
    const offenders: string[] = [];
    for (const path of listSourceFiles()) {
      if (path === THIS_FILE) continue;
      const source = await Bun.file(`${import.meta.dir}/${path}`).text();
      if (disablesArchitectureRule(source)) offenders.push(path);
    }
    expect(offenders).toEqual([]);
  });
});
