import { describe, expect, test } from "bun:test";

import { createDockerUse } from "@/server/application/docker-use";
import type { RepoConfigRead } from "@/server/application/ports/repo-config";

const present = (requires?: readonly "docker"[]): RepoConfigRead => ({
  kind: "present",
  config: {
    requires,
    setup: [],
    checks: [{ name: "test", run: "bun test" }],
    prTemplate: null,
    protectedPaths: [],
    workflowChanges: "hold",
  },
});

function uses(
  read: RepoConfigRead | undefined,
  ownerId: string | null,
  records: readonly string[] = [],
): boolean {
  const usesDocker = createDockerUse({
    configs: {
      last: () => (read === undefined ? undefined : { sha: "a", read }),
    },
    records: { list: () => records },
  });
  return usesDocker("acme/web", ownerId);
}

describe("createDockerUse", () => {
  test.each([
    ["the config needs Docker", present(["docker"]), true],
    ["the config needs nothing", present(), false],
    ["there is no config", { kind: "missing" }, false],
    ["the config was not read yet", undefined, false],
  ] as const)("answers by the config when %s", (_name, read, expected) => {
    expect(uses(read, null)).toBe(expected);
  });

  // サーバーを起こし直した直後は、設定をまだ読んでいない。
  test("says yes for a run that has a VM, whatever the config says", () => {
    expect(uses(undefined, "run-1", ["run-1"])).toBe(true);
  });

  test("does not take the VM of another run for its own", () => {
    expect(uses(undefined, "run-1", ["run-2"])).toBe(false);
  });
});
