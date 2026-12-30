import { expect, test } from "bun:test";

import { CONFIG_PATH as SERVER_CONFIG_PATH } from "@/server/domain/config-rules";
import { CONFIG_PATH } from "@/shared/config-path";

test("CONFIG_PATH is the path that the server reads", () => {
  expect(CONFIG_PATH).toBe(SERVER_CONFIG_PATH);
});
