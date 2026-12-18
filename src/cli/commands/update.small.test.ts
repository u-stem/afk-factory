import { describe, expect, test } from "bun:test";

import { cli } from "@/cli/fakes.test-support";
import { fakeUpdate, short } from "@/cli/service/update.test-support";

async function run(
  argv: readonly string[],
  options: Parameters<typeof fakeUpdate>[0] = {},
) {
  const fake = fakeUpdate(options);
  const result = await cli(["update", ...argv], {}, { service: fake.host });
  return { ...result, fake };
}

describe("afkctl update", () => {
  test("shows the versions with --check", async () => {
    const result = await run(["--check"]);

    expect(result.stdout).toContain(`最新のリリース  v1.1.0 (${short(2)})`);
  });

  test("exits with 0 with --check when there is an update", async () => {
    const result = await run(["--check"]);

    expect(result.code).toBe(0);
  });

  test("updates without --check", async () => {
    const result = await run([]);

    expect(result.stdout).toContain(
      `更新しました: v1.0.0 (${short(1)}) → v1.1.0 (${short(2)})`,
    );
  });

  test("exits with 1 when the update fails", async () => {
    const result = await run([], { fetchFails: true });

    expect(result.code).toBe(1);
  });

  test("says why on the standard error when the update fails", async () => {
    const result = await run([], { fetchFails: true });

    expect(result.stderr).toContain(
      "origin から最新の版を取得できませんでした。",
    );
  });

  test("lets --now through to the drain", async () => {
    const result = await run(["--now"], {
      server: {
        kind: "factory",
        running: true,
        inFlight: true,
        tag: "v1.0.0",
        commit: short(1),
      },
    });

    expect(result.code).toBe(0);
  });

  test("refuses a run in progress without --now", async () => {
    const result = await run([], {
      server: {
        kind: "factory",
        running: true,
        inFlight: true,
        tag: "v1.0.0",
        commit: short(1),
      },
    });

    expect(result.code).toBe(1);
  });

  test("refuses an argument", async () => {
    const result = await run(["now"]);

    expect(result.code).toBe(2);
  });

  test("shows help for the command", async () => {
    const result = await run(["--help"]);

    expect(result.stdout).toContain("afkctl update");
  });

  test("does not call the server API", async () => {
    const result = await run(["--check"]);

    expect(result.calls).toEqual([]);
  });
});
