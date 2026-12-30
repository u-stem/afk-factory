import { describe, expect, test } from "bun:test";

import { COMMANDS } from "@/cli/commands";
import { renderCompletion, SHELLS } from "@/cli/completion";
import { cli } from "@/cli/fakes.test-support";

describe("afktory completion", () => {
  test.each(SHELLS)("prints the script for %s", async (shell) => {
    const result = await cli(["completion", shell]);

    expect([result.code, result.stdout, result.calls]).toEqual([
      0,
      `${renderCompletion(shell, COMMANDS).join("\n")}\n`,
      [],
    ]);
  });

  test("lists itself among the commands it completes", async () => {
    const result = await cli(["completion", "bash"]);

    expect(result.stdout).toContain("completion");
  });

  test("names the shells that it knows for a shell that it does not", async () => {
    const result = await cli(["completion", "tcsh\u001b[2J"]);

    expect([result.code, result.stderr.split("\n").slice(0, 2)]).toEqual([
      2,
      [
        "afktory: シェルを読めません: tcsh[2J",
        "  次のどれかにしてください: zsh、bash",
      ],
    ]);
  });

  test("refuses a shell it cannot verify", async () => {
    const result = await cli(["completion", "fish"]);

    expect([result.code, result.stderr.split("\n")[0]]).toEqual([
      2,
      "afktory: シェルを読めません: fish",
    ]);
  });

  test("works when AFK_FACTORY_URL cannot be used", async () => {
    const result = await cli(
      ["completion", "zsh"],
      {},
      { env: { AFK_FACTORY_URL: "http://example.com" } },
    );

    expect(result.code).toBe(0);
  });
});
