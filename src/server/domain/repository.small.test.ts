import { describe, expect, test } from "bun:test";

import {
  isEnvironmentError,
  judgeRepositoryLookups,
  parseRepositoryReference,
  type RepositoryFieldError,
  type RepositoryLookupPlan,
  type RepositoryLookupResult,
  validateFullName,
} from "@/server/domain/repository";
import type { Result } from "@/server/domain/validation";

function failure(
  code: Exclude<RepositoryFieldError["code"], "ambiguous">,
): Result<string, RepositoryFieldError> {
  return { ok: false, errors: [{ field: "repository", code }] };
}

function found(fullName: string): RepositoryLookupResult {
  return { ok: true, fullName, isFork: false, parent: null };
}

const MISSING: RepositoryLookupResult = { ok: false, reason: "not_found" };

const FULL_NAME_PLAN: RepositoryLookupPlan = {
  references: ["acme/blog-web"],
  searched: undefined,
};

const NAME_PLAN: RepositoryLookupPlan = {
  references: ["acme/blog-web", "me/blog-web"],
  searched: { name: "blog-web", owners: ["acme", "me"] },
};

describe("parseRepositoryReference", () => {
  test.each([
    ["owner/name", "acme/blog-web"],
    ["surrounding spaces", "  acme/blog-web  "],
    ["https URL", "https://github.com/acme/blog-web"],
    ["https URL with .git", "https://github.com/acme/blog-web.git"],
    ["https URL with a trailing slash", "https://github.com/acme/blog-web/"],
    [
      "https URL with .git and a slash",
      "https://github.com/acme/blog-web.git/",
    ],
    ["upper-case scheme and host", "HTTPS://GitHub.com/acme/blog-web"],
    ["ssh URL", "git@github.com:acme/blog-web.git"],
    ["ssh URL without .git", "git@github.com:acme/blog-web"],
  ])("takes owner/name out of the input (%s)", (_case, input) => {
    expect(parseRepositoryReference(input)).toEqual({
      ok: true,
      value: "acme/blog-web",
    });
  });

  test("keeps the case as typed", () => {
    expect(parseRepositoryReference("Acme/Blog")).toEqual({
      ok: true,
      value: "Acme/Blog",
    });
  });

  test("does not strip .git from the plain owner/name form", () => {
    expect(parseRepositoryReference("acme/blog.git")).toEqual({
      ok: true,
      value: "acme/blog.git",
    });
  });

  test.each([
    ["owner of 39 letters", `${"a".repeat(39)}/blog`],
    ["owner with a hyphen", "acme-inc/blog"],
    ["name of 100 letters", `acme/${"a".repeat(100)}`],
    ["name with dots and underscores", "acme/my_repo.js"],
    ["name starting with a dot", "acme/.github"],
  ])("accepts names within the rules (%s)", (_case, input) => {
    expect(parseRepositoryReference(input).ok).toBe(true);
  });

  test.each([
    ["empty", ""],
    ["blank", "   "],
  ])("requires an input (%s)", (_case, input) => {
    expect(parseRepositoryReference(input)).toEqual(failure("required"));
  });

  test.each([
    ["no slash", "acme"],
    ["three parts", "acme/blog/web"],
    ["empty name", "acme/"],
    ["empty owner", "/blog"],
    ["other host", "https://gitlab.com/acme/blog"],
    ["other host without a scheme", "gitlab.com/acme/blog"],
    ["ssh URL of another host", "git@gitlab.com:acme/blog"],
    ["http URL", "http://github.com/acme/blog"],
    ["URL with a deeper path", "https://github.com/acme/blog/tree/main"],
    ["owner starting with a hyphen", "-acme/blog"],
    ["owner of 40 letters", `${"a".repeat(40)}/blog`],
    ["owner with a dot", "ac.me/blog"],
    ["name of 101 letters", `acme/${"a".repeat(101)}`],
    ["name of one dot", "acme/."],
    ["name of two dots", "acme/.."],
    ["name with a space", "acme/blog web"],
    ["name with a newline", "acme/blog\nx"],
    ["owner with a newline", "acme\n/blog"],
  ])("rejects an input of the wrong format (%s)", (_case, input) => {
    expect(parseRepositoryReference(input)).toEqual(failure("invalid_format"));
  });
});

describe("validateFullName", () => {
  test("accepts owner/name as it is", () => {
    expect(validateFullName("Acme/Blog")).toEqual({
      ok: true,
      value: "Acme/Blog",
    });
  });

  test.each([
    ["URL", "https://github.com/acme/blog"],
    ["surrounding spaces", " acme/blog "],
    ["no slash", "acme"],
    ["empty", ""],
  ])("rejects anything but owner/name (%s)", (_case, text) => {
    expect(validateFullName(text)).toEqual(failure("invalid_format"));
  });
});

describe("judgeRepositoryLookups", () => {
  test("registers the canonical name from GitHub", () => {
    const result = judgeRepositoryLookups(FULL_NAME_PLAN, [
      found("Acme/Blog-Web"),
    ]);

    expect(result).toEqual({ ok: true, value: "Acme/Blog-Web" });
  });

  test("registers the only repository found under the owners", () => {
    const result = judgeRepositoryLookups(NAME_PLAN, [
      MISSING,
      found("me/blog-web"),
    ]);

    expect(result).toEqual({ ok: true, value: "me/blog-web" });
  });

  test("offers every repository found under the owners", () => {
    const fork: RepositoryLookupResult = {
      ok: true,
      fullName: "me/blog-web",
      isFork: true,
      parent: "acme/blog-web",
    };

    const result = judgeRepositoryLookups(NAME_PLAN, [
      found("acme/blog-web"),
      fork,
    ]);

    expect(result).toEqual({
      ok: false,
      errors: [
        {
          field: "repository",
          code: "ambiguous",
          candidates: [
            { fullName: "acme/blog-web", isFork: false, parent: null },
            { fullName: "me/blog-web", isFork: true, parent: "acme/blog-web" },
          ],
        },
      ],
    });
  });

  test("keeps offering the candidates when another owner fails", () => {
    const plan: RepositoryLookupPlan = {
      references: ["acme/blog-web", "me/blog-web", "octo/blog-web"],
      searched: { name: "blog-web", owners: ["acme", "me", "octo"] },
    };

    const result = judgeRepositoryLookups(plan, [
      found("acme/blog-web"),
      found("me/blog-web"),
      { ok: false, reason: "gh_unavailable" },
    ]);

    expect(result.ok || result.errors.map((error) => error.code)).toEqual([
      "ambiguous",
    ]);
  });

  test("treats two answers for the same repository as one", () => {
    const result = judgeRepositoryLookups(NAME_PLAN, [
      found("acme/blog-web"),
      found("Acme/blog-web"),
    ]);

    expect(result).toEqual({ ok: true, value: "acme/blog-web" });
  });

  test.each([
    "gh_unavailable",
    "gh_unauthenticated",
    "gh_token_rejected",
  ] as const)(
    "trusts an environment error over a missing repository (%s)",
    (reason) => {
      const result = judgeRepositoryLookups(NAME_PLAN, [
        MISSING,
        { ok: false, reason },
      ]);

      expect(result).toEqual(failure(reason));
    },
  );

  test("trusts an environment error over a single repository found", () => {
    const result = judgeRepositoryLookups(NAME_PLAN, [
      found("acme/blog-web"),
      { ok: false, reason: "gh_unavailable" },
    ]);

    expect(result).toEqual(failure("gh_unavailable"));
  });

  test.each([
    ["token over login", "gh_unauthenticated", "gh_token_rejected"],
    ["login over unavailable", "gh_unavailable", "gh_unauthenticated"],
  ] as const)(
    "returns the environment error that is easiest to act on (%s)",
    (_case, first, expected) => {
      const result = judgeRepositoryLookups(NAME_PLAN, [
        { ok: false, reason: first },
        { ok: false, reason: expected },
      ]);

      expect(result).toEqual(failure(expected));
    },
  );

  test("reports a repository that GitHub cannot find", () => {
    const result = judgeRepositoryLookups(FULL_NAME_PLAN, [MISSING]);

    expect(result).toEqual(failure("not_found"));
  });

  test("names the owners searched for a name that GitHub cannot find", () => {
    const result = judgeRepositoryLookups(NAME_PLAN, [MISSING, MISSING]);

    expect(result).toEqual({
      ok: false,
      errors: [
        {
          field: "repository",
          code: "not_found",
          searched: { name: "blog-web", owners: ["acme", "me"] },
        },
      ],
    });
  });

  test.each([
    ["URL", "https://github.com/acme/blog"],
    ["empty", ""],
  ])(
    "treats an unexpected name from gh as unavailable (%s)",
    (_case, fullName) => {
      const result = judgeRepositoryLookups(FULL_NAME_PLAN, [found(fullName)]);

      expect(result).toEqual(failure("gh_unavailable"));
    },
  );
});

describe("isEnvironmentError", () => {
  test.each([
    "gh_unavailable",
    "gh_unauthenticated",
    "gh_token_rejected",
  ] as const)("blames the local environment (%s)", (code) => {
    expect(isEnvironmentError({ field: "repository", code })).toBe(true);
  });

  test.each([
    "required",
    "invalid_format",
    "not_found",
    "already_registered",
  ] as const)("blames the input (%s)", (code) => {
    expect(isEnvironmentError({ field: "repository", code })).toBe(false);
  });
});
