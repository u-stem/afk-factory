import { describe, expect, test } from "bun:test";

import { highestReleaseTag, isReleaseTag } from "@/cli/version";
import {
  highestReleaseTag as highestDomainReleaseTag,
  isReleaseTag as isDomainReleaseTag,
} from "@/server/domain/release-tag";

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

// 層の規則で、server は shared を、CLI は server の domain を import できないので、選び方も2か所に書いている。
describe("highestReleaseTag", () => {
  test.each([
    [["v0.9.0", "v0.10.0", "v0.2.0"]],
    [["v1.0.0", "v0.99.99"]],
    [["v0.0.9", "v0.0.10", "v0.1.0"]],
    [["nightly", "v0.3.0", "v0.4.0-rc1", "1.0.0"]],
    [["v297", "v1.2"]],
    [["v1.2.3", "v1.2.3"]],
    [["v1.2.99999999999999999999", "v0.0.1"]],
    [[]],
  ])("agrees with the domain on %j", (names) => {
    expect(highestReleaseTag(names) ?? null).toBe(
      highestDomainReleaseTag(names),
    );
  });
});
