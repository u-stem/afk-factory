import { describe, expect, test } from "bun:test";

import {
  EXTENSION_REPOSITORY_NAME_MAX_LENGTH,
  EXTENSION_TEMPLATE_FILES,
  parseExtensionRepositoryName,
} from "@/server/domain/extension-repository";

describe("parseExtensionRepositoryName", () => {
  test("reads a bare name as a repository under the login user", () => {
    expect(parseExtensionRepositoryName("blog-extension")).toEqual({
      ok: true,
      owner: null,
      name: "blog-extension",
      argument: "blog-extension",
    });
  });

  test("reads owner/name as an organization repository", () => {
    expect(parseExtensionRepositoryName("acme/blog-extension")).toEqual({
      ok: true,
      owner: "acme",
      name: "blog-extension",
      argument: "acme/blog-extension",
    });
  });

  test("trims surrounding whitespace", () => {
    expect(parseExtensionRepositoryName("  acme/blog  ")).toEqual({
      ok: true,
      owner: "acme",
      name: "blog",
      argument: "acme/blog",
    });
  });

  test("keeps the case of the name", () => {
    expect(parseExtensionRepositoryName("Acme/Blog_Kit.v2")).toEqual({
      ok: true,
      owner: "Acme",
      name: "Blog_Kit.v2",
      argument: "Acme/Blog_Kit.v2",
    });
  });

  test.each([
    ["a name of the longest length", "a".repeat(100)],
    ["a name with a leading dot", ".github"],
    ["a name with dots inside", "a..b"],
    ["a name that only contains git", "git"],
    ["a name that only contains wiki in the middle", "wiki.blog"],
    ["an owner of the longest length", `${"a".repeat(39)}/blog`],
    ["an owner with hyphens inside", "my-org/blog"],
  ])("accepts %s", (_case, input) => {
    expect(parseExtensionRepositoryName(input).ok).toBe(true);
  });

  test.each([
    ["empty", ""],
    ["blank", "   "],
  ])("refuses an %s input as required", (_case, input) => {
    expect(parseExtensionRepositoryName(input)).toEqual({
      ok: false,
      error: { code: "required" },
    });
  });

  test("refuses a name longer than the limit", () => {
    expect(parseExtensionRepositoryName("a".repeat(101))).toEqual({
      ok: false,
      error: { code: "too_long", max: EXTENSION_REPOSITORY_NAME_MAX_LENGTH },
    });
  });

  test.each([
    ["two slashes", "a/b/c"],
    ["an empty owner", "/blog"],
    ["an empty name", "acme/"],
    ["only a slash", "/"],
    ["a double slash", "acme//blog"],
  ])("refuses %s as an invalid format", (_case, input) => {
    expect(parseExtensionRepositoryName(input)).toEqual({
      ok: false,
      error: { code: "invalid_format" },
    });
  });

  test.each([
    ["a leading hyphen (read as an option)", "-blog"],
    ["an option", "--private"],
    ["inner whitespace", "my blog"],
    ["a tab", "my\tblog"],
    ["a newline inside", "my\nblog"],
    ["the parent folder", ".."],
    ["the current folder", "."],
    ["only dots", "..."],
    ["a .git suffix", "blog.git"],
    ["a .git suffix in capitals", "blog.GIT"],
    ["a .wiki suffix", "blog.wiki"],
    ["a .wiki suffix in capitals", "Blog.Wiki"],
    ["a question mark", "blog?"],
    ["a percent escape", "blog%2F"],
    ["non-ASCII letters", "ブログ"],
    ["a colon", "blog:main"],
    ["a backslash", "blog\\x"],
  ])("refuses a name with %s", (_case, input) => {
    expect(parseExtensionRepositoryName(input)).toEqual({
      ok: false,
      error: { code: "invalid_name" },
    });
  });

  test.each([
    ["a leading hyphen", "-acme/blog"],
    ["an underscore", "ac_me/blog"],
    ["a dot", "ac.me/blog"],
    ["more than 39 letters", `${"a".repeat(40)}/blog`],
    ["a parent folder", "../blog"],
    ["whitespace", "ac me/blog"],
  ])("refuses an owner with %s", (_case, input) => {
    expect(parseExtensionRepositoryName(input)).toEqual({
      ok: false,
      error: { code: "invalid_owner" },
    });
  });
});

describe("EXTENSION_TEMPLATE_FILES", () => {
  test("lists the README and the settings of the bundled template", () => {
    expect(EXTENSION_TEMPLATE_FILES).toEqual(["README.md", "settings.json"]);
  });
});
