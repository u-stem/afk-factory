import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { accessKeyFile, accessKeyReader } from "@/cli/access-key";
import {
  accessKeyPath,
  ensureAccessKey,
} from "@/server/infrastructure/access-key";
import { resolveDataHome } from "@/server/infrastructure/data-dir";

// 層の規則で、CLI は server の内側を import できないので、鍵の場所と形を写している。
// 写しが、サーバーの決め方と食い違っていないかを、ここで突き合わせる。
const HOME = "/Users/example";

describe("the place of the access key", () => {
  test.each([
    ["defaults", {}],
    ["absolute XDG_DATA_HOME", { XDG_DATA_HOME: "/Users/example/xdg" }],
    ["relative XDG_DATA_HOME", { XDG_DATA_HOME: "xdg" }],
    ["empty XDG_DATA_HOME", { XDG_DATA_HOME: "" }],
    [
      "a production server with its own data folder",
      { NODE_ENV: "production", AFK_FACTORY_DATA_DIR: "/t/d" },
    ],
  ])("agrees with the server (%s)", (_case, env) => {
    expect(accessKeyFile(env, HOME, 23500)).toBe(
      accessKeyPath(resolveDataHome(env, HOME), 23500),
    );
  });
});

describe("a key the server created", () => {
  let home = "";

  beforeAll(() => {
    home = mkdtempSync(join(tmpdir(), "access-key-parity-"));
  });

  afterAll(() => {
    rmSync(home, { recursive: true, force: true });
  });

  test("is read by the CLI", async () => {
    const key = ensureAccessKey(
      accessKeyPath(resolveDataHome({}, home), 23999),
    );

    expect(await accessKeyReader({}, home)(23999)).toBe(key);
  });
});
