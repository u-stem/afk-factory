import { describe, expect, test } from "bun:test";

const ARCHITECTURE_RULES = [
  "no-restricted-globals",
  "no-relative-parent-imports",
];

const THIS_FILE = "architecture.test.ts";

// Matches oxlint/eslint disable directives. The `rules` group is the text
// between the directive and the end of the comment, excluding the reason.
const DISABLE_DIRECTIVE =
  /(?:oxlint|eslint)-disable(?:-next-line|-line)?(?<rules>[^\n*]*)/g;

function disablesArchitectureRule(source: string): boolean {
  for (const match of source.matchAll(DISABLE_DIRECTIVE)) {
    const rulesAndReason = match.groups?.["rules"] ?? "";
    const rules = (rulesAndReason.split("--")[0] ?? "").trim();
    // A directive without rule names disables every rule.
    if (rules === "") return true;
    if (ARCHITECTURE_RULES.some((rule) => rules.includes(rule))) return true;
  }
  return false;
}

function listSourceFiles(): string[] {
  const glob = new Bun.Glob("**/*.{ts,tsx,mts,cts}");
  return Array.from(glob.scanSync({ cwd: import.meta.dir, dot: true }));
}

// Lint settings must live only in the root .oxlintrc.json. A nested
// .oxlintrc.json or any .eslintignore silently disables layer rules under
// oxlint's default config discovery.
function listLintConfigFiles(): string[] {
  const result = Bun.spawnSync(
    ["git", "ls-files", "--cached", "--others", "--exclude-standard"],
    { cwd: `${import.meta.dir}/..` },
  );
  return result.stdout
    .toString()
    .split("\n")
    .filter((path) => {
      const name = path.split("/").pop();
      return name === ".oxlintrc.json" || name === ".eslintignore";
    })
    .sort();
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

  test("ignores a disable of no-restricted-imports", () => {
    expect(
      disablesArchitectureRule(
        "// oxlint-disable-next-line no-restricted-imports -- reason",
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
