import { describe, expect, test } from "bun:test";

import { parseOrigin } from "@/cli/service/update-verify";

describe("parseOrigin", () => {
  test.each([
    "git@github.com:owner/repo.git",
    "git@github.com:owner/repo",
    "ssh://git@github.com/owner/repo.git",
    "ssh://git@github.com:22/owner/repo",
    "https://github.com/owner/repo.git",
    "https://github.com/owner/repo",
    "https://github.com/owner/repo/",
    "https://user@github.com/owner/repo.git",
  ])("reads the owner and the name of %s", (url) => {
    expect(parseOrigin(url)).toEqual({ owner: "owner", name: "repo" });
  });

  test("keeps dots and dashes in the name", () => {
    expect(parseOrigin("git@github.com:my-org/my.repo-x.git")).toEqual({
      owner: "my-org",
      name: "my.repo-x",
    });
  });

  test("ignores the spaces around the url", () => {
    expect(parseOrigin(" git@github.com:owner/repo.git\n")).toEqual({
      owner: "owner",
      name: "repo",
    });
  });

  test.each([
    "git@example.com:owner/repo.git",
    "https://example.com/owner/repo.git",
    "https://github.com/owner",
    "https://github.com/owner/repo/extra",
    "git@github.com:owner/repo?x=1.git",
    "git@github.com:owner/re po.git",
    "/local/path/repo",
    "",
  ])("does not read %p", (url) => {
    expect(parseOrigin(url)).toBeUndefined();
  });
});
