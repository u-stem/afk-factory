import { expect, test } from "bun:test";

import { readSystemTempFolders } from "@/server/infrastructure/confinement/system-temp-folders";

test("reads the two folders on macOS, and none elsewhere", () => {
  expect(readSystemTempFolders()).toHaveLength(
    process.platform === "darwin" ? 2 : 0,
  );
});
