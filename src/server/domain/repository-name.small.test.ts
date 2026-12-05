import { describe, expect, test } from "bun:test";

import { isFullName } from "@/server/domain/repository-name";

describe("isFullName", () => {
  test.each(["acme/web", "Acme-Labs/web.site_2", "acme/.github"])(
    "accepts an owner and a name (%s)",
    (fullName) => {
      expect(isFullName(fullName)).toBe(true);
    },
  );

  test.each([
    ["no slash", "acme"],
    ["two slashes", "acme/web/extra"],
    ["space", "acme/my web"],
    ["control character", "acme/web\n"],
    ["dot in the owner", "ac.me/web"],
    ["dot segment", "acme/."],
    ["parent segment", "acme/.."],
    ["empty name", "acme/"],
  ])("rejects a name that git must not use (%s)", (_case, fullName) => {
    expect(isFullName(fullName)).toBe(false);
  });
});
