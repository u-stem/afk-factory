import { describe, expect, test } from "bun:test";

const LAYERS = ["domain", "application", "infrastructure", "presentation"];

const KNOWN_DIRECTORIES = LAYERS.flatMap((layer) => [
  `server/${layer}/`,
  `client/${layer}/`,
]);

const KNOWN_FILES = [
  "server/main.ts",
  "client/main.tsx",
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
  const glob = new Bun.Glob("**/*.{ts,tsx}");
  return Array.from(glob.scanSync({ cwd: import.meta.dir }));
}

describe("isKnownLocation", () => {
  test("accepts a file in a server layer", () => {
    expect(isKnownLocation("server/domain/job.ts")).toBe(true);
  });

  test("accepts a file in a nested client layer directory", () => {
    expect(
      isKnownLocation("client/presentation/components/ui/button.tsx"),
    ).toBe(true);
  });

  test("accepts the client entry point", () => {
    expect(isKnownLocation("client/main.tsx")).toBe(true);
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

describe("src", () => {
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
