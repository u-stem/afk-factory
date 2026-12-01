import { describe, expect, test } from "bun:test";

const SERVER_LAYERS = [
  "domain",
  "application",
  "infrastructure",
  "presentation",
];

const KNOWN_DIRECTORIES = [
  ...SERVER_LAYERS.map((layer) => `server/${layer}/`),
  "client/app/",
  "client/components/",
  "client/hooks/",
  "client/lib/",
  "client/features/",
];

const KNOWN_FILES = [
  "server/main.ts",
  "client/main.tsx",
  "server/main.test.ts",
  "client/main.test.tsx",
  "architecture.test.ts",
];

const ARCHITECTURE_RULES = [
  "no-restricted-imports",
  "no-restricted-globals",
  "no-relative-parent-imports",
];

const THIS_FILE = "architecture.test.ts";

function isKnownLocation(path: string): boolean {
  return (
    KNOWN_FILES.includes(path) ||
    KNOWN_DIRECTORIES.some((directory) => path.startsWith(directory))
  );
}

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

describe("isKnownLocation", () => {
  test("accepts a file in a server layer", () => {
    expect(isKnownLocation("server/domain/job.ts")).toBe(true);
  });

  test("accepts a file in a nested client layer directory", () => {
    expect(isKnownLocation("client/components/ui/button.tsx")).toBe(true);
  });

  test("accepts the client entry point", () => {
    expect(isKnownLocation("client/main.tsx")).toBe(true);
  });

  test("accepts the server entry point", () => {
    expect(isKnownLocation("server/main.ts")).toBe(true);
  });

  test("accepts a test next to the client entry point", () => {
    expect(isKnownLocation("client/main.test.tsx")).toBe(true);
  });

  test("rejects an unknown server directory", () => {
    expect(isKnownLocation("server/utils/format.ts")).toBe(false);
  });

  test("rejects a directory whose name only starts with a layer name", () => {
    expect(isKnownLocation("server/domainx/job.ts")).toBe(false);
  });

  test("rejects a file directly under src", () => {
    expect(isKnownLocation("helpers.ts")).toBe(false);
  });
});

describe("disablesArchitectureRule", () => {
  test("detects a next-line disable of no-restricted-imports", () => {
    expect(
      disablesArchitectureRule(
        "// oxlint-disable-next-line no-restricted-imports -- reason",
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
        "// oxlint-disable-next-line eqeqeq -- unrelated to no-restricted-imports",
      ),
    ).toBe(false);
  });
});

describe("repository", () => {
  test("lint settings live only in the root .oxlintrc.json", () => {
    expect(listLintConfigFiles()).toEqual([".oxlintrc.json"]);
  });

  test("every source file is in a known location", () => {
    const unknown = listSourceFiles().filter((path) => !isKnownLocation(path));
    expect(unknown).toEqual([]);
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
