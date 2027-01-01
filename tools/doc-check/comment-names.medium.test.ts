import { describe, expect, test } from "bun:test";
import { join } from "node:path";

import {
  type CommentName,
  missingNames,
  readSource,
  wordsIn,
} from "./comment-names";

// コードのコメントがバッククォートで挙げる名前が、コードのどこかにあることを確かめる。
// 名前を変えたり消したりした後に、コメントに古い名前が残ることを防ぐ。
// 検査の決まりと限界は docs/development/testing.md の「コメントの名前」にある。

const REPO_ROOT = join(import.meta.dir, "..", "..");

// 失敗したときに、直し方を示す。
const HOW_TO_FIX =
  "A comment names something that the code does not have. Write the current name, or remove the sentence. For a name from outside this repository, add it to ALLOWED in tools/doc-check/comment-names.medium.test.ts with its kind.";

// コードにないが、コメントに書いてよい名前。分類ごとに、理由を添える。
const ALLOWED: readonly {
  readonly reason: string;
  readonly names: readonly string[];
}[] = [
  {
    reason: "Web, React and UI library APIs, including their internals",
    names: [
      "BaseRouteValue",
      "FocusScope",
      "PresenceChild",
      "PushSubscription",
      "branchNodes",
      "distanceThreshold",
      "forwardRef",
      "selectedItemId",
      "useReducedMotion",
    ],
  },
  {
    reason: "Syntax of Mermaid diagrams",
    names: ["UpdateRelStyle"],
  },
  {
    reason: "APIs of development tools",
    names: ["recordVideo"],
  },
  {
    reason: "Names in the schema and the data of GitHub",
    names: [
      "NOT_PLANNED",
      "RepositoryPermission",
      "closingIssuesReferences",
      "followRenames",
      "name_shortcode",
      "resolutionReason",
    ],
  },
  {
    reason: "Settings and inputs of git, claude and package managers",
    names: [
      "CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC",
      "bundleDependencies",
      "includeIf",
      "run_in_background",
    ],
  },
  {
    reason: "Names of the operating system and of protocols",
    names: ["EX_TEMPFAIL", "SSL_CERT_FILE", "sockaddr_un"],
  },
  {
    reason: "Types of Tailscale and OpenTelemetry",
    names: ["ExportLogsServiceRequest", "ServeConfig"],
  },
  {
    reason: "A name in the example script of docs/development/preview.md",
    names: ["LOOK_MS"],
  },
  {
    reason: "A part of an error name, quoted as an example of a false match",
    names: ["eNotFound"],
  },
];

// この検査自身は、許す名前と、見本の名前を文字列で持つので、名前の出どころに数えない。
const OWN_TESTS = /^tools\/doc-check\/comment-names\..*test\.ts$/;

// 名前の出どころにするだけで、コメントは読まないファイル。
const DATA_FILES = ["*.sql", "*.json", "*.toml", "*.yml", "*.css", "*.sh"];

// まだコミットしていないファイルも読む。消しただけで、索引に残るファイルは読まない。
async function filesOf(patterns: readonly string[]): Promise<string[]> {
  const listed =
    await Bun.$`git ls-files -z --cached --others --exclude-standard -- ${patterns}`
      .cwd(REPO_ROOT)
      .text();
  const files = listed.split("\0").filter((file) => file !== "");
  const present = await Promise.all(
    files.map((file) => Bun.file(join(REPO_ROOT, file)).exists()),
  );
  return files.filter((_file, index) => present[index]);
}

const textOf = (file: string) => Bun.file(join(REPO_ROOT, file)).text();

async function scan(): Promise<{
  readonly code: readonly string[];
  readonly missing: readonly CommentName[];
}> {
  const code = await filesOf([
    "src/*.ts",
    "src/*.tsx",
    "tools/*.ts",
    "e2e/*.ts",
  ]);
  const known = new Set<string>();
  const names: CommentName[] = [];
  for (const path of code) {
    const source = readSource({ path, text: await textOf(path) });
    names.push(...source.names);
    if (OWN_TESTS.test(path)) continue;
    for (const word of source.words) known.add(word);
  }
  for (const path of await filesOf([...DATA_FILES, "bin/*"])) {
    for (const word of wordsIn(await textOf(path))) known.add(word);
  }
  return { code, missing: missingNames(names, known) };
}

const { code, missing } = await scan();
const allowed = ALLOWED.flatMap(({ names }) => names);

describe("the names in the code comments", () => {
  test("are read from the code of src/, tools/ and e2e/", () => {
    expect(
      ["src/", "tools/", "e2e/"].filter((folder) =>
        code.some((path) => path.startsWith(folder)),
      ),
    ).toEqual(["src/", "tools/", "e2e/"]);
  });

  test("are all names that the code has", () => {
    const unknown = missing
      .filter(({ name }) => !allowed.includes(name))
      .map(({ path, line, name }) => `${path}:${line} ${name}`);

    expect(unknown, HOW_TO_FIX).toEqual([]);
  });

  test("need every name of the allow list", () => {
    const names = new Set(missing.map(({ name }) => name));

    expect(
      allowed.filter((name) => !names.has(name)),
      "Remove the name from ALLOWED. The code has it now, or no comment quotes it any more.",
    ).toEqual([]);
  });
});
