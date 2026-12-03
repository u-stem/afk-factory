import { describe, expect, test } from "bun:test";

import {
  ALREADY_REGISTERED,
  isEnvironmentError,
  judgeRepositoryLookups,
  parseRepositoryReference,
  planRepositoryLookup,
  type RepositoryFieldError,
  type RepositoryLookupPlan,
  type RepositoryLookupResult,
  validateFullName,
} from "@/server/domain/repository";
import type { Result } from "@/server/domain/validation";

function failure<T = string>(
  code: Exclude<RepositoryFieldError["code"], "ambiguous">,
): Result<T, RepositoryFieldError> {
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
      value: { kind: "full_name", fullName: "acme/blog-web" },
    });
  });

  test("keeps the case as typed", () => {
    expect(parseRepositoryReference("Acme/Blog")).toEqual({
      ok: true,
      value: { kind: "full_name", fullName: "Acme/Blog" },
    });
  });

  test("does not strip .git from the plain owner/name form", () => {
    expect(parseRepositoryReference("acme/blog.git")).toEqual({
      ok: true,
      value: { kind: "full_name", fullName: "acme/blog.git" },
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
    ["https URL of an owner only", "https://github.com/acme"],
    ["https URL of an owner only with a slash", "https://github.com/acme/"],
    ["ssh URL of an owner only", "git@github.com:acme"],
    ["lone name of one dot", "."],
    ["lone name of two dots", ".."],
    ["lone name of 101 letters", "a".repeat(101)],
    ["lone name with a space", "blog web"],
    ["lone name with a colon", "gitlab.com:blog"],
  ])("rejects an input of the wrong format (%s)", (_case, input) => {
    expect(parseRepositoryReference(input)).toEqual(failure("invalid_format"));
  });
});

describe("parseRepositoryReference without an owner", () => {
  test.each([
    ["name", "blog-web", "blog-web"],
    ["surrounding spaces", "  blog-web  ", "blog-web"],
    ["name starting with a dot", ".github", ".github"],
    ["name with dots and underscores", "my_repo.js", "my_repo.js"],
    ["name of 100 letters", "a".repeat(100), "a".repeat(100)],
  ])("takes a name without an owner (%s)", (_case, input, name) => {
    expect(parseRepositoryReference(input)).toEqual({
      ok: true,
      value: { kind: "name", name },
    });
  });
});

describe("planRepositoryLookup", () => {
  test("asks about owner/name as it is", () => {
    const plan = planRepositoryLookup(
      { kind: "full_name", fullName: "acme/blog-web" },
      ["me"],
    );

    expect(plan).toEqual({
      ok: true,
      value: { references: ["acme/blog-web"], searched: undefined },
    });
  });

  test("asks about a name under every owner in order", () => {
    const plan = planRepositoryLookup({ kind: "name", name: "blog-web" }, [
      "acme",
      "me",
    ]);

    expect(plan).toEqual({
      ok: true,
      value: {
        references: ["acme/blog-web", "me/blog-web"],
        searched: { name: "blog-web", owners: ["acme", "me"] },
      },
    });
  });

  test("asks for an owner for a name without registered owners", () => {
    const plan = planRepositoryLookup({ kind: "name", name: "blog-web" }, []);

    expect(plan).toEqual(failure("owner_required"));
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
    const result = judgeRepositoryLookups(
      FULL_NAME_PLAN,
      [found("Acme/Blog-Web")],
      [],
    );

    expect(result).toEqual({ ok: true, value: "Acme/Blog-Web" });
  });

  test("registers the only repository found under the owners", () => {
    const result = judgeRepositoryLookups(
      NAME_PLAN,
      [MISSING, found("me/blog-web")],
      [],
    );

    expect(result).toEqual({ ok: true, value: "me/blog-web" });
  });

  test("offers every repository found under the owners", () => {
    const fork: RepositoryLookupResult = {
      ok: true,
      fullName: "me/blog-web",
      isFork: true,
      parent: "acme/blog-web",
    };

    const result = judgeRepositoryLookups(
      NAME_PLAN,
      [found("acme/blog-web"), fork],
      [],
    );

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

    const result = judgeRepositoryLookups(
      plan,
      [
        found("acme/blog-web"),
        found("me/blog-web"),
        { ok: false, reason: "gh_unavailable" },
      ],
      [],
    );

    expect(result.ok || result.errors.map((error) => error.code)).toEqual([
      "ambiguous",
    ]);
  });

  test("treats two answers for the same repository as one", () => {
    const result = judgeRepositoryLookups(
      NAME_PLAN,
      [found("acme/blog-web"), found("Acme/blog-web")],
      [],
    );

    expect(result).toEqual({ ok: true, value: "acme/blog-web" });
  });

  test.each([
    "gh_unavailable",
    "gh_unauthenticated",
    "gh_token_rejected",
  ] as const)(
    "trusts an environment error over a missing repository (%s)",
    (reason) => {
      const result = judgeRepositoryLookups(
        NAME_PLAN,
        [MISSING, { ok: false, reason }],
        [],
      );

      expect(result).toEqual(failure(reason));
    },
  );

  test("trusts an environment error over a single repository found", () => {
    const result = judgeRepositoryLookups(
      NAME_PLAN,
      [found("acme/blog-web"), { ok: false, reason: "gh_unavailable" }],
      [],
    );

    expect(result).toEqual(failure("gh_unavailable"));
  });

  test.each([
    ["token over login", "gh_unauthenticated", "gh_token_rejected"],
    ["login over unavailable", "gh_unavailable", "gh_unauthenticated"],
  ] as const)(
    "returns the environment error that is easiest to act on (%s)",
    (_case, first, expected) => {
      const result = judgeRepositoryLookups(
        NAME_PLAN,
        [
          { ok: false, reason: first },
          { ok: false, reason: expected },
        ],
        [],
      );

      expect(result).toEqual(failure(expected));
    },
  );

  test("reports a repository that GitHub cannot find", () => {
    const result = judgeRepositoryLookups(FULL_NAME_PLAN, [MISSING], []);

    expect(result).toEqual(failure("not_found"));
  });

  test("names the owners searched for a name that GitHub cannot find", () => {
    const result = judgeRepositoryLookups(NAME_PLAN, [MISSING, MISSING], []);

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
      const result = judgeRepositoryLookups(
        FULL_NAME_PLAN,
        [found(fullName)],
        [],
      );

      expect(result).toEqual(failure("gh_unavailable"));
    },
  );
});

describe("judgeRepositoryLookups with registered repositories", () => {
  test.each([
    ["same case", "acme/blog-web"],
    ["other case", "ACME/Blog-Web"],
  ])(
    "registers the only repository left after dropping the registered ones (%s)",
    (_case, registered) => {
      const result = judgeRepositoryLookups(
        NAME_PLAN,
        [found("acme/blog-web"), found("me/blog-web")],
        [registered],
      );

      expect(result).toEqual({ ok: true, value: "me/blog-web" });
    },
  );

  test("offers only the repositories that are not registered yet", () => {
    const plan: RepositoryLookupPlan = {
      references: ["acme/blog-web", "me/blog-web", "octo/blog-web"],
      searched: { name: "blog-web", owners: ["acme", "me", "octo"] },
    };

    const result = judgeRepositoryLookups(
      plan,
      [found("acme/blog-web"), found("me/blog-web"), found("octo/blog-web")],
      ["me/blog-web"],
    );

    expect(result).toEqual({
      ok: false,
      errors: [
        {
          field: "repository",
          code: "ambiguous",
          candidates: [
            { fullName: "acme/blog-web", isFork: false, parent: null },
            { fullName: "octo/blog-web", isFork: false, parent: null },
          ],
        },
      ],
    });
  });

  test.each<[string, RepositoryLookupPlan, RepositoryLookupResult[]]>([
    ["full name", FULL_NAME_PLAN, [found("Acme/Blog-Web")]],
    ["every owner", NAME_PLAN, [found("acme/blog-web"), found("me/blog-web")]],
    [
      "the only owner that has it",
      NAME_PLAN,
      [found("acme/blog-web"), MISSING],
    ],
  ])(
    "answers already registered when every repository found is registered (%s)",
    (_case, plan, lookups) => {
      const result = judgeRepositoryLookups(plan, lookups, [
        "acme/blog-web",
        "me/blog-web",
      ]);

      expect(result).toEqual({ ok: false, errors: [ALREADY_REGISTERED] });
    },
  );

  test.each<[string, RepositoryLookupResult[]]>([
    [
      "one left",
      [
        found("acme/blog-web"),
        found("me/blog-web"),
        { ok: false, reason: "gh_unavailable" },
      ],
    ],
    [
      "none left",
      [
        found("acme/blog-web"),
        MISSING,
        { ok: false, reason: "gh_unavailable" },
      ],
    ],
  ])(
    "trusts an environment error over what is left after dropping (%s)",
    (_case, lookups) => {
      const plan: RepositoryLookupPlan = {
        references: ["acme/blog-web", "me/blog-web", "octo/blog-web"],
        searched: { name: "blog-web", owners: ["acme", "me", "octo"] },
      };

      const result = judgeRepositoryLookups(plan, lookups, ["acme/blog-web"]);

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
