import { describe, expect, test } from "bun:test";

import { codexGapsOf } from "@/server/domain/codex-gap";
import type { ProductStageExtensions } from "@/server/domain/extension";

const stage = (
  overrides: Partial<ProductStageExtensions> = {},
): ProductStageExtensions => ({
  stage: "repository",
  sha: "a",
  instructions: [],
  skills: [],
  agents: [],
  mcpServers: {},
  allow: [],
  deny: [],
  reserved: [],
  skipped: [],
  ...overrides,
});
const named = (...names: readonly string[]) =>
  names.map((name) => ({ name, source: "/a" }));

describe("codexGapsOf", () => {
  test("finds nothing in what codex can be given", () => {
    expect(
      codexGapsOf("confined", [
        stage({
          stage: "factory",
          mcpServers: { "afk-github": {} },
          deny: ["Bash(git push:*)"],
        }),
        stage({ allow: ["Bash(ls)"] }),
      ]),
    ).toEqual([]);
  });

  test.each([
    ["sandbox", "the VM for Docker"],
    ["mac", "commands without the confinement"],
  ] as const)("names the place %s", (place, gap) => {
    expect(codexGapsOf(place, [])).toEqual([gap]);
  });

  test.each([
    ["skills", { skills: named("a", "b") }, "the skills a, b"],
    ["sub-agents", { agents: named("a") }, "the sub-agents a"],
    ["MCP servers", { mcpServers: { wiki: {} } }, "the MCP servers wiki"],
    [
      "hooks",
      { stage: "product", hooks: true },
      "the hooks of the product extension",
    ],
    ["deny rules", { deny: ["Read(./.env)"] }, "the deny rules Read(./.env)"],
  ] as const)("names the %s", (_part, overrides, gap) => {
    expect(codexGapsOf("confined", [stage(overrides)])).toEqual([gap]);
  });

  // 初期設定の実行では、本体も skill を持つ。
  test("names a skill of the factory too", () => {
    expect(
      codexGapsOf("confined", [
        stage({ stage: "factory", skills: named("initial-setup") }),
      ]),
    ).toEqual(["the skills initial-setup"]);
  });

  test.each([
    [5, "the skills s0, s1, s2, s3, s4"],
    [7, "the skills s0, s1, s2, s3, s4 and 2 more"],
  ])("names at most 5 of %d", (count, gap) => {
    const names = Array.from({ length: count }, (_, index) => `s${index}`);

    expect(
      codexGapsOf("confined", [stage({ skills: named(...names) })]),
    ).toEqual([gap]);
  });
});
