import { describe, expect, test } from "bun:test";

import { RELEASE_TAG } from "@/cli/version";
import { isReleaseTag } from "@/server/domain/release-tag";

// サーバーの domain と CLI が、同じ名前をリリースのタグとして受けるか。
describe("RELEASE_TAG", () => {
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
    "",
  ])("agrees with the domain on %j", (name) => {
    expect(RELEASE_TAG.test(name)).toBe(isReleaseTag(name));
  });
});
