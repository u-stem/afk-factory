import { describe, expect, test } from "bun:test";

import { runAttached } from "@/cli/service/attached-process";

const ENV = { PATH: "/usr/bin:/bin" };

describe("runAttached", () => {
  test("gives the exit code of the command", async () => {
    expect(await runAttached(["sh", "-c", "exit 3"], ENV)).toBe(3);
  });

  test("hands over the given environment", async () => {
    const code = await runAttached(["sh", "-c", 'test "$WORD" = yes'], {
      ...ENV,
      WORD: "yes",
    });

    expect(code).toBe(0);
  });

  // 打ったフォルダにある設定を、道具に読ませないため。
  test("does not run in the folder of the caller", async () => {
    const command = ["sh", "-c", 'test "$(pwd -P)" != "$CALLER"'];

    expect(await runAttached(command, { ...ENV, CALLER: process.cwd() })).toBe(
      0,
    );
  });

  test("gives nothing when the command cannot start", async () => {
    expect(await runAttached(["no-such-command-here"], ENV)).toBeUndefined();
  });
});
