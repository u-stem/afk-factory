import { describe, expect, test } from "bun:test";

// 抑止コメントで外してはいけない規則。層の規則と、関数の複雑さ(`tools/complexity/`)。
const UNSUPPRESSIBLE_RULES = [
  "complexity",
  "no-restricted-globals",
  "no-restricted-imports",
  "no-relative-parent-imports",
];

const THIS_FILE = "architecture.medium.test.ts";

// oxlint と eslint の抑止コメントに一致する。
// `rules` のグループには、規則の名前と、その後ろの理由（`--` 以降）が入る。
const DISABLE_DIRECTIVE =
  /(?:oxlint|eslint)-disable(?:-next-line|-line)?(?<rules>[^\n*]*)/g;

function disablesUnsuppressibleRule(source: string): boolean {
  for (const match of source.matchAll(DISABLE_DIRECTIVE)) {
    const rulesAndReason = match.groups?.["rules"] ?? "";
    const rules = (rulesAndReason.split("--")[0] ?? "").trim();
    // 規則の名前が無い抑止は、すべての規則を外す。
    if (rules === "") return true;
    if (UNSUPPRESSIBLE_RULES.some((rule) => rules.includes(rule))) return true;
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

const REPOSITORY_ROOT = `${import.meta.dir}/..`;

// git ls-files の出力を、-z の区切り（NUL）で分けて返す。
// -z を付けないと、ASCII 以外のパスが引用符付きで返り、パターンに一致しなくなる。
function gitListFiles(...args: string[]): string[] {
  const result = Bun.spawnSync(["git", "ls-files", "-z", ...args], {
    cwd: REPOSITORY_ROOT,
  });
  if (!result.success) {
    throw new Error(`git ls-files failed: ${result.stderr.toString()}`);
  }
  return result.stdout.toString().split("\0").filter(Boolean);
}

// 追跡中と、追跡していないが無視もされていないファイル。
// node_modules や作業用の文書は .gitignore で外れる。
// 追跡中でも、ディスクから消えた（まだ staging していない移動や削除の）ファイルは除く。
function listRepositoryFiles(): string[] {
  const deleted = new Set(gitListFiles("--deleted"));
  return gitListFiles("--cached", "--others", "--exclude-standard").filter(
    (path) => !deleted.has(path),
  );
}

// lint の設定は、リポジトリ直下の .oxlintrc.json だけに置く。
// oxlint は設定ファイルを自動で探すので、入れ子の設定や .eslintignore があると、
// 層の規則が黙って外れてしまう。
function listLintConfigFiles(): string[] {
  return listRepositoryFiles().filter(isLintConfigFile).sort();
}

// bun test が探すファイルの名前。node_modules/bun-types/docs/test/discovery.mdx に従う。
const TEST_FILE = /[._](?:test|spec)\.[cm]?[jt]sx?$/;

function isTestFile(path: string): boolean {
  return TEST_FILE.test(path);
}

function listTestFiles(): string[] {
  return listRepositoryFiles().filter(isTestFile).sort();
}

function isTypeScriptFile(path: string): boolean {
  return /\.[cm]?tsx?$/.test(path);
}

type TestSize = "small" | "medium";

// サイズは Google のテストサイズに従う。定義は docs/development/testing.md にある。
const SIZED_TEST_FILE = /\.(?<size>small|medium)\.test\.[cm]?tsx?$/;

function testSizeOf(path: string): TestSize | undefined {
  const size = SIZED_TEST_FILE.exec(path)?.groups?.["size"];
  return size === "small" || size === "medium" ? size : undefined;
}

// small のテストで禁じる入出力。
// ソースを文字列として探すだけなので、import した製品のコードを経由した入出力は見つけられない。
const IO_PATTERNS: ReadonlyArray<readonly [name: string, pattern: RegExp]> = [
  ["file system module", /["'](?:node:)?fs(?:\/promises)?["']/],
  ["process module", /["'](?:node:)?child_process["']/],
  ["network module", /["'](?:node:)?(?:net|http|https|http2|dgram|tls)["']/],
  ["bun:sqlite", /["']bun:sqlite["']/],
  [
    "Bun I/O API",
    /\bBun\.(?:file|write|spawn|spawnSync|Glob|serve|connect|listen|udpSocket)\b|\bBun\.\$/,
  ],
  ["fetch", /\bfetch\s*\(/],
  ["WebSocket", /\bnew\s+WebSocket\b/],
];

function findIoUsage(source: string): string[] {
  return IO_PATTERNS.filter(([, pattern]) => pattern.test(source)).map(
    ([name]) => name,
  );
}

// サーバーの入口(`src/server/main.ts`)を起こすテストは、新しい版の見張りを、偽の CLI にするか、動かさないようにする。
// 見張りは、渡さなければ本物の `bin/afktory` を動かし、本物の HOME の launchd と、動かしているチェックアウトに触れるため。
// 次のどれかを、そのテストのソースが持つことを求める。
// - `AFKTORY_CLI_PATH`: 偽の CLI を渡す
// - `AFKTORY_VERSION_OVERRIDE`: 版を固定する。固定した版では、偽の CLI を渡さなければ、見張りは動かない
// - `serverEnv(`: 隔離したサーバーの環境を作る。偽の CLI を、いつも渡す
const SPAWNS_SERVER = /Bun\.spawn(?:Sync)?\(\s*\[[^\]]*src\/server\/main\.ts/;
const WATCH_GUARDS = [
  "AFKTORY_CLI_PATH",
  "AFKTORY_VERSION_OVERRIDE",
  "serverEnv(",
];

function startsServerWithRealWatch(source: string): boolean {
  return (
    SPAWNS_SERVER.test(source) &&
    !WATCH_GUARDS.some((guard) => source.includes(guard))
  );
}

// サーバーの一時ファイルは、`privateTemp()` の下に置く。
// OS の一時フォルダは、囲いの中で動くリポジトリのコマンドも書けるので、サーバーが囲いの外で読むものを置かない。
const SYSTEM_TEMP = /\btmpdir\b|\benv\.TMPDIR\b/;
const SERVER_SOURCE_FILE = /^server\/(?!.*\.test(?:-support)?\.).*\.ts$/;
const PRIVATE_TEMP_FILE = "server/infrastructure/private-temp.ts";

// テストの準備で開く DB は、マイグレーション済みのテンプレートの写し（`openTestDatabase`）にする。
// `openDatabase(":memory:")` は、開くたびにすべてのマイグレーションを当てて遅いため（docs/development/testing.md）。
// `openDatabase` そのものと、写しが `openDatabase` と揃うことを確かめるテストだけは、呼んでよい。
// 見つけられるのは、`openDatabase(` に `:memory:` の文字列を直に渡した呼び出しだけである。
// 補助の関数を通す呼び出しと、定数で渡す呼び出しは、見つけられない。
const MIGRATES_IN_MEMORY = /\bopenDatabase\(\s*["'`]:memory:["'`]/;
const IN_MEMORY_MIGRATION_ALLOWED = [
  "src/server/infrastructure/db/test-database.medium.test.ts",
  // 見分ける関数のテストが、呼び出しを文字列として持つ。
  `src/${THIS_FILE}`,
];

function migratesInMemory(source: string): boolean {
  return MIGRATES_IN_MEMORY.test(source);
}

// domain の最上位にある、文字列の並びの型(`readonly string[]`、`string[]`、`ReadonlyArray<string>`、`Array<string>`)を付けた定数の宣言。名前が入る。
// 値の集まりが閉じているなら、`as const` の配列から型を導く。型と配列の写しが、食い違うのを防ぐため。
// 見つけられるのは、開いた文字列の並びだけである。
// `ReadonlySet<string>` と、手で書いた union の型を付けた配列(`readonly Kind[]`)は、見つけられない。
const LOOSE_STRING_LIST =
  /^(?:export )?const (?<name>\w+): (?:readonly string\[\]|string\[\]|ReadonlyArray<string>|Array<string>) =/gm;

function findLooseStringLists(source: string): string[] {
  return Array.from(
    source.matchAll(LOOSE_STRING_LIST),
    (match) => match.groups?.["name"] ?? "",
  );
}

// 閉じた値の集まりでない文字列の並びだけを、理由つきで許す。キーは `<src からのパス>:<定数の名前>`。
const OPEN_STRING_LISTS: ReadonlyMap<string, string> = new Map([
  [
    "server/domain/code-kind.ts:TEST_SUPPORT_PATTERNS",
    "テストだけが使うファイルを指す glob で、対になる型を持たない",
  ],
  [
    "server/domain/code-kind.ts:GENERATED_PATTERNS",
    "道具が書くファイルを指す glob で、対になる型を持たない",
  ],
  [
    "server/domain/code-kind.ts:DOCUMENT_PATTERNS",
    "文書を指す glob で、対になる型を持たない",
  ],
  [
    "server/domain/code-kind.ts:BEHAVIOUR_TEXT_PATTERNS",
    "動きを変えうる文書を指す glob で、対になる型を持たない",
  ],
  [
    "server/domain/review-flags.ts:TEST_FILE_PATTERNS",
    "テストのファイルを指す glob で、対になる型を持たない",
  ],
  [
    "server/domain/review-flags.ts:DEPENDENCY_FILE_NAMES",
    "依存の定義のファイル名で、リポジトリが持つ名前の一覧であり、型にならない",
  ],
  [
    "server/domain/review-aspect.ts:INTERFACE_PATTERNS",
    "外部とのつなぎ目のファイルを指す glob で、対になる型を持たない",
  ],
  [
    "server/domain/read-guard.ts:GUARDED_READ_TOOLS",
    "読む道具と GitHub を読む道具の、2つの `as const` の配列から、実行時に導く名前の並びである",
  ],
  [
    "server/domain/run.ts:AGENT_BRANCH_PREFIXES",
    "ブランチの種別の表から、実行時に導く文字列の並びである",
  ],
  [
    "server/domain/work-log-summary.ts:SUMMARIZED_TOOLS",
    "要約の表の鍵から、実行時に導く道具の名前の並びである",
  ],
]);

const DOMAIN_SOURCE_FILE =
  /^server\/domain\/(?:(?!.*\.test(?:-support)?\.)[^/]+)\.ts$/;

// ルーターの `onBeforeNavigate` は、置き換え(`redirect`)が1度起きると、二度と出なくなる。
// 画面の移り始めは、`subscribeNavigationStart`(`onBeforeLoad`)で受け取る。
const NAVIGATION_EVENT = /\bonBeforeNavigate\b/;

// 名前を書いてよいのは、その理由を説明する、`subscribeNavigationStart` とそのテストだけである。
const NAVIGATION_EVENT_ALLOWED = new Set([
  "client/lib/navigation-start.ts",
  "client/lib/navigation-start.small.test.ts",
]);

function usesNavigationEvent(source: string): boolean {
  return NAVIGATION_EVENT.test(source);
}

// 画面の API の呼び出しは、`createApiClient` を通す。`hc` や `fetch` を直に呼ぶと、アクセスキーが付かない。
const CLIENT_SOURCE_FILE = /^client\/(?!.*\.test(?:-support)?\.).*\.tsx?$/;

// `hono/client` からの import のうち、型だけでないもの。名前の並びが入る。
const HONO_CLIENT_IMPORT =
  /import\s+(?<type>type\s+)?\{(?<names>[^}]*)\}\s*from\s*["']hono\/client["']/g;

// API のパスを直に書いた `fetch`。
const DIRECT_API_FETCH = /\bfetch\s*\(\s*["'`]\/api\b/;

const API_CLIENT_FILE = "client/lib/api-client.ts";

function callsApiDirectly(source: string): boolean {
  if (DIRECT_API_FETCH.test(source)) return true;
  return Array.from(source.matchAll(HONO_CLIENT_IMPORT)).some(
    (match) =>
      match.groups?.["type"] === undefined &&
      (match.groups?.["names"] ?? "")
        .split(",")
        .some((name) => name.trim() === "hc"),
  );
}

// アプリの名前を書いてよいファイル。サーバーは `shared` を import できないので、2つある。
const APP_NAME_FILES = new Set([
  "shared/app-name.ts",
  "server/domain/app-name.ts",
]);

// テストは、期待する文に名前を書いてよい。
const NAMED_SOURCE_FILE = /^(?!.*\.test(?:-support)?\.).*\.tsx?$/;

// 署名のメールアドレスの中の、GitHub のアカウントの名前は、アプリの名前と数えない。
const APP_NAME_LITERAL = /(?<!\+)\bafktory\b/;

const COMMENT = /\/\*[\s\S]*?\*\/|(?<=^|\s)\/\/.*$/gm;

function writesAppName(source: string): boolean {
  return APP_NAME_LITERAL.test(source.replaceAll(COMMENT, ""));
}

// 読む文の大きさ(13px から 16px)を直に書いたクラス。名前のある大きさを使わないと、スマホの幅で大きくならない。
// 印の中の文字(12px 以下)と、スマホだけの部品の 17px は、幅で変わらないので、直に書いてよい。
const FIXED_READING_SIZE = /\btext-\[(?:12\.5|13|14|15|16)px\]/g;

function findFixedReadingSizes(source: string): string[] {
  return Array.from(source.matchAll(FIXED_READING_SIZE), ([name]) => name);
}

describe("findFixedReadingSizes", () => {
  test("finds a reading size written by hand", () => {
    expect(
      findFixedReadingSizes('"md:text-[13px] text-[15px]/relaxed"'),
    ).toEqual(["text-[13px]", "text-[15px]"]);
  });

  test("ignores the sizes with a name, and the sizes that no width changes", () => {
    expect(
      findFixedReadingSizes('"text-note text-sm text-[11px] text-[17px]"'),
    ).toEqual([]);
  });
});

describe("writesAppName", () => {
  test.each([
    'const title = "afktory のセットアップ";',
    "<p>\n  afktory {serverVersion}\n</p>",
  ])("finds the name in %j", (source) => {
    expect(writesAppName(source)).toBe(true);
  });

  test.each([
    "// afktory の画面。",
    "/** afktory の画面。 */",
    'const email = "1+afktory@users.noreply.github.com";',
    "`${APP_NAME} のセットアップ`",
  ])("ignores %j", (source) => {
    expect(writesAppName(source)).toBe(false);
  });
});

describe("callsApiDirectly", () => {
  test.each([
    ["the RPC client", 'import { hc } from "hono/client";'],
    [
      "the RPC client among types",
      'import { hc, type InferResponseType } from "hono/client";',
    ],
    ["a fetch of the API", 'await fetch("/api/factory");'],
    ["a fetch with a template", "await fetch(`/api/work-items/${id}`);"],
  ])("finds %s", (_case, source) => {
    expect(callsApiDirectly(source)).toBe(true);
  });

  test.each([
    [
      "a type import",
      'import type { InferResponseType, hc } from "hono/client";',
    ],
    [
      "a type among the names",
      'import { type hc, something } from "hono/client";',
    ],
    ["a fetch of the page", 'fetch("/", { cache: "no-store" });'],
  ])("ignores %s", (_case, source) => {
    expect(callsApiDirectly(source)).toBe(false);
  });
});

describe("usesNavigationEvent", () => {
  test("finds a subscription to the event", () => {
    expect(
      usesNavigationEvent('router.subscribe("onBeforeNavigate", () => {});'),
    ).toBe(true);
  });

  test("ignores the event that replaces it", () => {
    expect(usesNavigationEvent('router.subscribe("onBeforeLoad", fn);')).toBe(
      false,
    );
  });

  test("ignores a longer name that only contains it", () => {
    expect(usesNavigationEvent("const onBeforeNavigateAll = 1;")).toBe(false);
  });
});

describe("findLooseStringLists", () => {
  test.each([
    ["const", 'const NAMES: readonly string[] = ["a"];'],
    ["export const", 'export const NAMES: readonly string[] = ["a"];'],
    ["a mutable array type", 'const NAMES: string[] = ["a"];'],
    ["ReadonlyArray", 'const NAMES: ReadonlyArray<string> = ["a"];'],
    ["Array", 'const NAMES: Array<string> = ["a"];'],
  ])("finds a %s declaration", (_case, source) => {
    expect(findLooseStringLists(source)).toEqual(["NAMES"]);
  });

  test.each([
    ["as const", 'const NAMES = ["a"] as const;'],
    ["a union element type", 'const NAMES: readonly Kind[] = ["a"];'],
    ["a set of strings", 'const NAMES: ReadonlySet<string> = new Set(["a"]);'],
    ["a parameter default", "function f(names: readonly string[] = []) {}"],
    ["an indented declaration", '  const NAMES: readonly string[] = ["a"];'],
  ])("ignores %s", (_case, source) => {
    expect(findLooseStringLists(source)).toEqual([]);
  });
});

describe("disablesUnsuppressibleRule", () => {
  test.each([
    [
      "next-line disable",
      "// oxlint-disable-next-line no-restricted-globals -- reason",
    ],
    ["complexity disable", "// oxlint-disable-next-line complexity -- reason"],
    ["blanket block disable", "/* oxlint-disable */"],
    [
      "eslint-style line disable",
      "// eslint-disable-line import/no-relative-parent-imports",
    ],
    ["directive with only a reason", "// oxlint-disable-next-line -- reason"],
    [
      "rule inside a comma-separated list",
      "// oxlint-disable-next-line eqeqeq, no-restricted-globals -- reason",
    ],
  ])("detects a disable of a rule that must stay on (%s)", (_case, source) => {
    expect(disablesUnsuppressibleRule(source)).toBe(true);
  });

  test.each([
    [
      "unrelated rule",
      "// oxlint-disable-next-line typescript/consistent-type-assertions -- reason",
    ],
    [
      "rule name only in the reason",
      "// oxlint-disable-next-line eqeqeq -- unrelated to no-restricted-globals",
    ],
  ])("ignores a disable of other rules (%s)", (_case, source) => {
    expect(disablesUnsuppressibleRule(source)).toBe(false);
  });
});

describe("isLintConfigFile", () => {
  test.each([
    ["nested .oxlintrc.jsonc", "src/server/.oxlintrc.jsonc"],
    ["oxlint.config.ts", "src/x/oxlint.config.ts"],
    [".eslintignore", ".eslintignore"],
  ])("detects a lint config file (%s)", (_case, path) => {
    expect(isLintConfigFile(path)).toBe(true);
  });

  test("ignores an ordinary source file", () => {
    expect(isLintConfigFile("src/x/config.ts")).toBe(false);
  });
});

describe("isTestFile", () => {
  test.each([
    ["test.ts", "a.test.ts"],
    ["sized tsx", "a.small.test.tsx"],
    ["underscore test", "a_test.ts"],
    ["spec", "a.spec.ts"],
    ["underscore spec js", "a_spec.js"],
    ["test.mjs", "a.test.mjs"],
  ])("treats files that bun test discovers as tests (%s)", (_case, path) => {
    expect(isTestFile(path)).toBe(true);
  });

  test.each([
    ["plain source", "a.ts"],
    ["bare test name", "test.ts"],
    ["testing suffix", "a.testing.ts"],
    ["test support", "a.test-support.ts"],
  ])("ignores files that are not tests (%s)", (_case, path) => {
    expect(isTestFile(path)).toBe(false);
  });
});

describe("testSizeOf", () => {
  test.each<[string, string, TestSize]>([
    ["small", "src/x/a.small.test.ts", "small"],
    ["medium", "tools/x/a.medium.test.ts", "medium"],
    ["small tsx", "src/x/a.small.test.tsx", "small"],
  ])("reads the size from the file name (%s)", (_case, path, size) => {
    expect(testSizeOf(path)).toBe(size);
  });

  test.each([
    ["no size", "src/x/a.test.ts"],
    ["size word as the whole name", "src/x/small.test.ts"],
    ["spec file", "src/x/a.spec.ts"],
  ])("finds no size in an unsized file name (%s)", (_case, path) => {
    expect(testSizeOf(path)).toBeUndefined();
  });
});

describe("migratesInMemory", () => {
  test.each([
    ["double quotes", 'db = openDatabase(":memory:");'],
    ["single quotes", "db = openDatabase(':memory:');"],
    ["a line break", 'db = openDatabase(\n  ":memory:",\n);'],
    ["a template literal", "db = openDatabase(`:memory:`);"],
  ])("finds a migrated in-memory database (%s)", (_case, source) => {
    expect(migratesInMemory(source)).toBe(true);
  });

  test.each([
    ["the template copy", "db = openTestDatabase();"],
    ["a file database", 'db = openDatabase(join(dir, "app.db"));'],
  ])("ignores other ways to open a database (%s)", (_case, source) => {
    expect(migratesInMemory(source)).toBe(false);
  });
});

describe("startsServerWithRealWatch", () => {
  test("finds a test that starts the server without a guard", () => {
    expect(
      startsServerWithRealWatch(
        'Bun.spawn(["bun", join(ROOT, "src/server/main.ts")], { env: {} });',
      ),
    ).toBe(true);
  });

  test("finds the start when the arguments are on several lines", () => {
    expect(
      startsServerWithRealWatch(
        'Bun.spawn([\n  process.execPath,\n  join(ROOT, "src/server/main.ts"),\n], {});',
      ),
    ).toBe(true);
  });

  test.each([
    "AFKTORY_CLI_PATH: fake",
    "AFKTORY_VERSION_OVERRIDE: FIXED",
    "const env = serverEnv(root, bin, process.env, network);",
  ])("accepts a start that has the guard %s", (guard) => {
    expect(
      startsServerWithRealWatch(
        `${guard}\nBun.spawn(["bun", join(ROOT, "src/server/main.ts")], {});`,
      ),
    ).toBe(false);
  });

  test("ignores a file that only names the entry as data", () => {
    expect(
      startsServerWithRealWatch(
        'const args = ["/bin/bun", "src/server/main.ts"]; Bun.spawn(["plutil"]);',
      ),
    ).toBe(false);
  });
});

describe("findIoUsage", () => {
  test.each([
    [
      "node:fs",
      'import { readFileSync } from "node:fs";',
      "file system module",
    ],
    [
      "fs/promises",
      'import { readFile } from "fs/promises";',
      "file system module",
    ],
    [
      "child_process",
      'import { spawn } from "node:child_process";',
      "process module",
    ],
    ["node:http", 'import http from "node:http";', "network module"],
    ["bun:sqlite", 'import { Database } from "bun:sqlite";', "bun:sqlite"],
    ["Bun.file", 'await Bun.file("a.txt").text();', "Bun I/O API"],
    ["Bun.spawnSync", 'Bun.spawnSync(["git", "status"]);', "Bun I/O API"],
    ["Bun shell", "await Bun.$`ls`;", "Bun I/O API"],
    ["fetch", 'await fetch("http://127.0.0.1/");', "fetch"],
  ])("detects an I/O API (%s)", (_case, source, usage) => {
    expect(findIoUsage(source)).toEqual([usage]);
  });

  test.each([
    ["name starting with fetch", "fetchItems();"],
    ["node:path", 'import { join } from "node:path";'],
  ])("ignores code without I/O (%s)", (_case, source) => {
    expect(findIoUsage(source)).toEqual([]);
  });
});

describe("repository", () => {
  test("lint settings live only in the root .oxlintrc.json", () => {
    expect(listLintConfigFiles()).toEqual([".oxlintrc.json"]);
  });

  test("no file disables a rule that must stay on", async () => {
    const offenders: string[] = [];
    // 複雑さの検査は `tools/` と `e2e/` も測るので、`src/` の外も見る。
    for (const path of listRepositoryFiles().filter(isTypeScriptFile)) {
      if (path === `src/${THIS_FILE}`) continue;
      const source = await Bun.file(`${REPOSITORY_ROOT}/${path}`).text();
      if (disablesUnsuppressibleRule(source)) offenders.push(path);
    }
    expect(offenders).toEqual([]);
  });

  test("the client subscribes to navigation starts only through subscribeNavigationStart", async () => {
    const offenders: string[] = [];
    for (const path of listSourceFiles()) {
      if (!path.startsWith("client/") || NAVIGATION_EVENT_ALLOWED.has(path)) {
        continue;
      }
      const source = await Bun.file(`${import.meta.dir}/${path}`).text();
      if (usesNavigationEvent(source)) {
        offenders.push(
          `${path}: use subscribeNavigationStart (src/client/lib/navigation-start.ts) instead of onBeforeNavigate; the router stops emitting onBeforeNavigate for good after the first redirect`,
        );
      }
    }
    expect(offenders).toEqual([]);
  });

  test("the client writes no reading size by hand", async () => {
    const offenders: string[] = [];
    for (const path of listSourceFiles()) {
      if (!CLIENT_SOURCE_FILE.test(path)) continue;
      const source = await Bun.file(`${import.meta.dir}/${path}`).text();
      for (const size of findFixedReadingSizes(source)) {
        offenders.push(
          `${path}: use a size with a name instead of ${size}, such as text-note or text-read (src/client/styles/globals.css); a size written by hand stays small on a phone`,
        );
      }
    }
    expect(offenders).toEqual([]);
  });

  test("the name of the app is written only in APP_NAME", async () => {
    const offenders: string[] = [];
    for (const path of listSourceFiles()) {
      if (!NAMED_SOURCE_FILE.test(path) || APP_NAME_FILES.has(path)) continue;
      const source = await Bun.file(`${import.meta.dir}/${path}`).text();
      if (writesAppName(source)) {
        offenders.push(
          `${path}: use APP_NAME (src/shared/app-name.ts, or src/server/domain/app-name.ts in the server) instead of the name itself`,
        );
      }
    }
    expect(offenders).toEqual([]);
  });

  test("the client calls the API only through createApiClient", async () => {
    const offenders: string[] = [];
    for (const path of listSourceFiles()) {
      if (!CLIENT_SOURCE_FILE.test(path) || path === API_CLIENT_FILE) continue;
      const source = await Bun.file(`${import.meta.dir}/${path}`).text();
      if (callsApiDirectly(source)) offenders.push(path);
    }
    expect(offenders).toEqual([]);
  });

  test("domain keeps no open string list constant outside the allowlist", async () => {
    const offenders: string[] = [];
    for (const path of listSourceFiles()) {
      if (!DOMAIN_SOURCE_FILE.test(path)) continue;
      const source = await Bun.file(`${import.meta.dir}/${path}`).text();
      for (const name of findLooseStringLists(source)) {
        if (!OPEN_STRING_LISTS.has(`${path}:${name}`)) {
          offenders.push(`${path}: ${name}`);
        }
      }
    }
    expect(offenders).toEqual([]);
  });

  test("every allowlisted string list still exists", async () => {
    const missing: string[] = [];
    for (const key of OPEN_STRING_LISTS.keys()) {
      const [path = "", name = ""] = key.split(":");
      const source = await Bun.file(`${import.meta.dir}/${path}`).text();
      if (!findLooseStringLists(source).includes(name)) missing.push(key);
    }
    expect(missing).toEqual([]);
  });

  test("every test file declares its size", () => {
    const unsized = listTestFiles().filter(
      (path) => testSizeOf(path) === undefined,
    );
    expect(unsized).toEqual([]);
  });

  test("tests that start the server never run the real CLI for the release watch", async () => {
    const offenders: string[] = [];
    for (const path of listTestFiles()) {
      const source = await Bun.file(`${REPOSITORY_ROOT}/${path}`).text();
      if (startsServerWithRealWatch(source)) offenders.push(path);
    }
    expect(offenders).toEqual([]);
  });

  test("the server keeps its temporary files only in privateTemp", async () => {
    const offenders: string[] = [];
    for (const path of listSourceFiles()) {
      if (!SERVER_SOURCE_FILE.test(path) || path === PRIVATE_TEMP_FILE)
        continue;
      const source = await Bun.file(`${import.meta.dir}/${path}`).text();
      if (SYSTEM_TEMP.test(source.replaceAll(COMMENT, ""))) {
        offenders.push(path);
      }
    }
    expect(offenders).toEqual([]);
  });

  test("tests open their setup database from the migrated template", async () => {
    const offenders: string[] = [];
    for (const path of listTestFiles()) {
      if (IN_MEMORY_MIGRATION_ALLOWED.includes(path)) continue;
      const source = await Bun.file(`${REPOSITORY_ROOT}/${path}`).text();
      if (migratesInMemory(source)) offenders.push(path);
    }
    expect(offenders).toEqual([]);
  });

  test("small tests use no files, processes, or network", async () => {
    const offenders: string[] = [];
    for (const path of listTestFiles()) {
      if (testSizeOf(path) !== "small") continue;
      const source = await Bun.file(`${REPOSITORY_ROOT}/${path}`).text();
      for (const usage of findIoUsage(source)) {
        offenders.push(`${path}: ${usage}`);
      }
    }
    expect(offenders).toEqual([]);
  });
});
