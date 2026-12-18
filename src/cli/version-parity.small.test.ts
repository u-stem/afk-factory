import { describe, expect, test } from "bun:test";

import { isReleaseTag } from "@/cli/version";
import { isReleaseTag as isDomainReleaseTag } from "@/server/domain/release-tag";

// サーバーの domain と CLI が、同じ名前をリリースのタグとして受けるか。
describe("isReleaseTag", () => {
  test.each([
    "v0.0.0",
    "v0.1.1",
    "v12.34.56",
    "v1",
    "v1.2",
    "v1.2.3.4",
    "v01.2.3",
    "v1.2.3-rc1",
    "v1.2.3+build",
    "V1.2.3",
    "1.2.3",
    "v297",
    "v1.2.3\n",
    "v9007199254740991.0.0",
    "v1.9007199254740992.0",
    "v1.2.99999999999999999999",
    "",
  ])("agrees with the domain on %j", (name) => {
    expect(isReleaseTag(name)).toBe(isDomainReleaseTag(name));
  });

  test("rejects a number beyond the safe integers", () => {
    expect(isReleaseTag("v1.2.99999999999999999999")).toBe(false);
  });
});
