/**
 * import の向きの規則。SSOT は docs/development/dependency-rules.md にある。
 *
 * TypeScript 7.0 には JavaScript のコンパイラ API が無いので、swc のパーサーを使う。
 * `tsPreCompilationDeps` は指定しない。コンパイラ API が必要なうえ、
 * swc でも型だけの import は検出できるため。
 */
// テストファイル(*.test.ts)と、テストだけが使う補助(*.test-support.ts)。どちらも本番のコードからは import できない。
const TEST = "\\.test\\.[cm]?tsx?$|\\.test-support\\.[cm]?tsx?$";
const server = (layer) => `^src/server/${layer}/`;
const SHARED = "^src/client/(components|hooks|lib)/";
// client と cli が共有する、純粋な関数と言葉。
const COMMON = "^src/shared/";
const EXTERNAL = { dependencyTypes: ["npm", "core"] };
const FEATURE = "^src/client/features/[^/]+/(api|components|hooks|lib)/";
const KNOWN = [
  "^src/cli/",
  COMMON,
  "^src/server/(domain|application|infrastructure|presentation)/",
  "^src/server/main\\.ts$",
  "^src/client/(app|components|diagram|hooks|lib|styles)/",
  FEATURE,
  "^src/client/(main\\.tsx|index\\.html|index\\.css)$",
].join("|");

module.exports = {
  options: {
    parser: "swc",
    tsConfig: { fileName: "tsconfig.json" },
    doNotFollow: { path: "node_modules" },
    // package.json の exports だけで公開されたサブパス（`hono/factory` など）を解決する。
    // 条件は、Bun が ESM を読むときと同じものに絞る。
    enhancedResolveOptions: {
      exportsFields: ["exports"],
      conditionNames: ["bun", "import", "default"],
    },
  },
  forbidden: [
    {
      name: "no-test-imports",
      severity: "error",
      comment:
        "Production code must not import test files or test support (*.test-support.ts).",
      from: { path: "^src/", pathNot: TEST },
      to: { path: TEST },
    },
    {
      name: "no-cross-feature-imports",
      severity: "error",
      comment: "A feature must not import another feature.",
      from: { path: "^src/client/features/([^/]+)/", pathNot: TEST },
      to: {
        path: "^src/client/features/",
        pathNot: "^src/client/features/$1/",
      },
    },
    // 許可リストと重複するが、分かりやすいエラーメッセージを出すために置いている。
    {
      name: "server-types-only",
      severity: "error",
      comment:
        "features/*/api may reach server/presentation with `import type` only.",
      from: { path: "^src/client/features/[^/]+/api/", pathNot: TEST },
      to: { path: server("presentation"), dependencyTypesNot: ["type-only"] },
    },
    {
      name: "shared-types-only",
      severity: "error",
      comment:
        "shared may reach server/presentation with `import type` only (the AppType of the API).",
      from: { path: COMMON, pathNot: TEST },
      to: { path: server("presentation"), dependencyTypesNot: ["type-only"] },
    },
    {
      name: "cli-types-only",
      severity: "error",
      comment:
        "cli may reach server/presentation with `import type` only (the AppType of the API).",
      from: { path: "^src/cli/", pathNot: TEST },
      to: { path: server("presentation"), dependencyTypesNot: ["type-only"] },
    },
    {
      name: "cli-no-server-internals",
      severity: "error",
      comment:
        "cli is an HTTP client. It must not reach the database or the use cases, nor the client code.",
      from: { path: "^src/cli/", pathNot: TEST },
      to: {
        path: "^src/server/(?!presentation/)|^src/client/",
      },
    },
    {
      name: "no-unknown-location",
      severity: "error",
      comment:
        "Files must live in a location listed in docs/development/dependency-rules.md.",
      from: {},
      to: { path: "^src/", pathNot: KNOWN },
    },
  ],
  allowed: [
    { from: { path: TEST }, to: {} },

    { from: { path: server("domain") }, to: { path: server("domain") } },
    {
      from: { path: server("application") },
      to: { path: `${server("application")}|${server("domain")}` },
    },
    {
      from: { path: server("infrastructure") },
      to: {
        path: `${server("infrastructure")}|${server("application")}|${server("domain")}`,
      },
    },
    { from: { path: server("infrastructure") }, to: EXTERNAL },
    {
      from: { path: server("presentation") },
      to: {
        path: `${server("presentation")}|${server("application")}|${server("domain")}`,
      },
    },
    { from: { path: server("presentation") }, to: EXTERNAL },
    // スマホへの通知の文を、画面と同じものにするため、起動の起点だけは shared も読む。
    {
      from: { path: "^src/server/main\\.ts$" },
      to: {
        path: `^src/server/(domain|application|infrastructure|presentation)/|^src/client/index\\.html$|${COMMON}`,
      },
    },
    { from: { path: "^src/server/main\\.ts$" }, to: EXTERNAL },

    {
      from: { path: "^src/cli/" },
      to: { path: `^src/cli/|${COMMON}` },
    },
    { from: { path: "^src/cli/" }, to: EXTERNAL },
    {
      from: { path: "^src/cli/" },
      to: { path: server("presentation"), dependencyTypes: ["type-only"] },
    },

    // shared は純粋に保つ。外部パッケージは hono の型だけで、Node と Bun の組み込み、React は読まない。
    { from: { path: COMMON }, to: { path: COMMON } },
    {
      from: { path: COMMON },
      to: { path: "^node_modules/hono/", dependencyTypes: ["type-only"] },
    },
    {
      from: { path: COMMON },
      to: { path: server("presentation"), dependencyTypes: ["type-only"] },
    },

    { from: { path: SHARED }, to: { path: `${SHARED}|${COMMON}` } },
    { from: { path: SHARED }, to: EXTERNAL },
    {
      from: { path: FEATURE },
      to: { path: `${FEATURE}|${SHARED}|${COMMON}` },
    },
    { from: { path: FEATURE }, to: EXTERNAL },
    // 画面に出すガイドの本文。読むのは、ページの一覧を持つ1つのファイルだけである。
    {
      from: { path: "^src/client/features/docs/lib/doc-pages\\.ts$" },
      to: { path: "^docs/guide/[^/]+\\.md$" },
    },
    {
      from: { path: "^src/client/features/[^/]+/api/" },
      to: { path: server("presentation"), dependencyTypes: ["type-only"] },
    },
    // 図を描く Web Worker。ほかのファイルからは import しない(画面のファイルに、図を描く道具を混ぜないため)。
    {
      from: { path: "^src/client/diagram/" },
      to: { path: "^src/client/(diagram|lib)/" },
    },
    { from: { path: "^src/client/diagram/" }, to: EXTERNAL },
    {
      from: { path: "^src/client/app/" },
      to: { path: `^src/client/app/|${FEATURE}|${SHARED}|${COMMON}` },
    },
    { from: { path: "^src/client/app/" }, to: EXTERNAL },
    {
      from: { path: "^src/client/main\\.tsx$" },
      to: { path: "^src/client/app/|^src/client/index\\.css$" },
    },
    { from: { path: "^src/client/main\\.tsx$" }, to: EXTERNAL },
  ],
  allowedSeverity: "error",
};
