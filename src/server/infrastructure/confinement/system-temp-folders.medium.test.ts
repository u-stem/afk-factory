import { describe, expect, test } from "bun:test";

import { readSystemTempFolders } from "@/server/infrastructure/confinement/system-temp-folders";

describe("readSystemTempFolders", () => {
  test("reads the folder of temporary files and the one of caches", () => {
    expect(readSystemTempFolders("/bin/echo")).toEqual([
      "DARWIN_USER_TEMP_DIR",
      "DARWIN_USER_CACHE_DIR",
    ]);
  });

  test("has none where the system does not know the names", () => {
    expect(readSystemTempFolders("/usr/bin/false")).toEqual([]);
  });

  // 既定のコマンドを通るテストは、これだけである。macOS でない CI でも流す。
  test("knows both on macOS, and none elsewhere", () => {
    expect(readSystemTempFolders()).toHaveLength(
      process.platform === "darwin" ? 2 : 0,
    );
  });
});
