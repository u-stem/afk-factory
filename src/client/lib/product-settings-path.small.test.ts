import { describe, expect, test } from "bun:test";

import { parseSettingsRepository } from "@/client/lib/product-settings-path";

describe("parseSettingsRepository", () => {
  test("keeps a repository name", () => {
    expect(parseSettingsRepository("acme/web")).toBe("acme/web");
  });

  test.each([
    ["an empty string", ""],
    ["a number the router parsed", 12],
    ["nothing", undefined],
    ["an object", { name: "web" }],
  ])("drops %s", (_case, value) => {
    expect(parseSettingsRepository(value)).toBeUndefined();
  });
});
