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
        stage({ allow: ["Bash(ls)"], skills: named("deploy") }),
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
    ["sub-agents", { agents: named("a", "b") }, "the sub-agents a, b"],
    ["MCP servers", { mcpServers: { wiki: {} } }, "the MCP servers wiki"],
    [
      "hooks",
      { stage: "product", hooks: true },
      "the hooks of the product extension",
    ],
    [
      "hooks of skills",
      { stage: "product", skillsWithHooks: ["deploy"] },
      "the hooks of the skills deploy",
    ],
    ["deny rules", { deny: ["Read(./.env)"] }, "the deny rules Read(./.env)"],
  ] as const)("names the %s", (_part, overrides, gap) => {
    expect(codexGapsOf("confined", [stage(overrides)])).toEqual([gap]);
  });

  test("leaves out the hooks of a skill that the repository replaces", () => {
    expect(
      codexGapsOf("confined", [
        stage({ stage: "product", skillsWithHooks: ["deploy"] }),
        stage({ skills: named("deploy") }),
      ]),
    ).toEqual([]);
  });

  test.each([
    [5, "the sub-agents s0, s1, s2, s3, s4"],
    [7, "the sub-agents s0, s1, s2, s3, s4 and 2 more"],
  ])("names at most 5 of %d", (count, gap) => {
    const names = Array.from({ length: count }, (_, index) => `s${index}`);

    expect(
      codexGapsOf("confined", [stage({ agents: named(...names) })]),
    ).toEqual([gap]);
  });
});
