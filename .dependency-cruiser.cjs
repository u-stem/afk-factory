/**
 * Import-direction rules. The canonical rules are in docs/architecture.md.
 * TypeScript 7.0 has no JavaScript compiler API, so the swc parser is used.
 */
const TEST = "\\.test\\.[cm]?tsx?$";
const server = (layer) => `^src/server/${layer}/`;
const SHARED = "^src/client/(components|hooks|lib)/";
const EXTERNAL = { pathNot: "^src/" };

module.exports = {
  options: {
    parser: "swc",
    tsConfig: { fileName: "tsconfig.json" },
    doNotFollow: { path: "node_modules" },
  },
  forbidden: [
    {
      name: "no-test-imports",
      severity: "error",
      comment: "Production code must not import test files.",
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
    {
      name: "server-types-only",
      severity: "error",
      comment:
        "features/*/api may reach server/presentation with `import type` only.",
      from: { path: "^src/client/features/[^/]+/api/", pathNot: TEST },
      to: { path: server("presentation"), dependencyTypesNot: ["type-only"] },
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
    {
      from: { path: "^src/server/main\\.ts$" },
      to: {
        path: "^src/server/(domain|application|infrastructure|presentation)/|^src/client/index\\.html$",
      },
    },
    { from: { path: "^src/server/main\\.ts$" }, to: EXTERNAL },

    { from: { path: SHARED }, to: { path: SHARED } },
    { from: { path: SHARED }, to: EXTERNAL },
    {
      from: { path: "^src/client/features/" },
      to: { path: `^src/client/features/|${SHARED}` },
    },
    { from: { path: "^src/client/features/" }, to: EXTERNAL },
    {
      from: { path: "^src/client/features/[^/]+/api/" },
      to: { path: server("presentation"), dependencyTypes: ["type-only"] },
    },
    {
      from: { path: "^src/client/app/" },
      to: { path: `^src/client/(app|features)/|${SHARED}` },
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
