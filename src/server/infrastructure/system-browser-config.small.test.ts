import { describe, expect, test } from "bun:test";

import {
  InvalidOpenerPathError,
  resolveOpenerCommand,
} from "@/server/infrastructure/system-browser-config";

describe("resolveOpenerCommand", () => {
  test("opens with the system command on macOS", () => {
    expect(resolveOpenerCommand({}, "darwin")).toBe("/usr/bin/open");
  });

  test("cannot open on another OS", () => {
    expect(resolveOpenerCommand({}, "linux")).toBeUndefined();
  });

  test.each(["darwin", "linux"])("uses the given command on %s", (platform) => {
    const env = { AFK_FACTORY_OPENER_PATH: "/tmp/fake/open" };

    expect(resolveOpenerCommand(env, platform)).toBe("/tmp/fake/open");
  });

  // 版を固定した見本と e2e のサーバーが、利用者のブラウザを開かないようにする。
  test("opens nothing when the version is fixed and no command is given", () => {
    const env = { AFK_FACTORY_VERSION_OVERRIDE: "v0.2.0@abc" };

    expect(resolveOpenerCommand(env, "darwin")).toBeUndefined();
  });

  test("refuses a command that is not an absolute path", () => {
    expect(() =>
      resolveOpenerCommand({ AFK_FACTORY_OPENER_PATH: "bin/open" }, "darwin"),
    ).toThrow(InvalidOpenerPathError);
  });
});
