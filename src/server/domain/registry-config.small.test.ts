import { describe, expect, test } from "bun:test";

import {
  bunfigFacts,
  decideRegistry,
  decideRegistryAcross,
  mergeRegistryFacts,
  NO_REGISTRY_FACTS,
  npmrcFacts,
  type RegistryRules,
  yarnrcFacts,
} from "@/server/domain/registry-config";

describe("npmrcFacts", () => {
  test("reads nothing from an empty file", () => {
    expect(npmrcFacts("")).toEqual(NO_REGISTRY_FACTS);
  });

  test.each([
    ["the public registry", "registry=https://registry.npmjs.org/"],
    [
      "the public registry without a slash",
      "registry=https://registry.npmjs.org",
    ],
    [
      "the public registry in capitals",
      "registry=HTTPS://Registry.NpmJS.org//",
    ],
    ["the public registry in quotes", 'registry="https://registry.npmjs.org/"'],
    ["spaces around the equals sign", "registry = https://registry.npmjs.org/"],
  ])("does not count %s as another registry", (_case, text) => {
    expect(npmrcFacts(text).defaultOther).toBe(false);
  });

  test.each([
    ["a private host", "registry=https://npm.acme.dev/"],
    [
      "a mirror of the public registry",
      "registry=https://registry.yarnpkg.com/",
    ],
    ["a plain http address", "registry=http://registry.npmjs.org/"],
    ["an empty value", "registry="],
    ["an environment variable", "registry=${NPM_REGISTRY}"],
    ["a lookalike host", "registry=https://registry.npmjs.org.evil.example/"],
    [
      "a path under the public host",
      "registry=https://registry.npmjs.org/acme/",
    ],
  ])("counts %s as another registry", (_case, text) => {
    expect(npmrcFacts(text).defaultOther).toBe(true);
  });

  test("uses the last registry line", () => {
    expect(
      npmrcFacts(
        "registry=https://npm.acme.dev/\nregistry=https://registry.npmjs.org/",
      ).defaultOther,
    ).toBe(false);
  });

  test("reads a scope that points to another registry", () => {
    expect(
      npmrcFacts("@acme:registry=https://npm.acme.dev/").otherScopes,
    ).toEqual(["acme"]);
  });

  test("lowercases the scope", () => {
    expect(
      npmrcFacts("@Acme:registry=https://npm.acme.dev/").otherScopes,
    ).toEqual(["acme"]);
  });

  test("does not count a scope that points to the public registry", () => {
    expect(
      npmrcFacts("@acme:registry=https://registry.npmjs.org/").otherScopes,
    ).toEqual([]);
  });

  test("uses the last line of a scope", () => {
    expect(
      npmrcFacts(
        "@acme:registry=https://npm.acme.dev/\n@acme:registry=https://registry.npmjs.org/",
      ).otherScopes,
    ).toEqual([]);
  });

  test("skips comments, blank lines and lines without an equals sign", () => {
    expect(
      npmrcFacts(
        "# registry=https://x/\n; @a:registry=https://x/\n\nnoequals\n",
      ),
    ).toEqual(NO_REGISTRY_FACTS);
  });

  test("reads lines that end with a carriage return", () => {
    expect(npmrcFacts("registry=https://npm.acme.dev/\r\n").defaultOther).toBe(
      true,
    );
  });

  test("does not keep an auth token", () => {
    expect(
      JSON.stringify(
        npmrcFacts(
          "//npm.acme.dev/:_authToken=SECRET-TOKEN\n@a:registry=https://npm.acme.dev/",
        ),
      ),
    ).not.toContain("SECRET");
  });

  test("does not keep a password in a registry URL", () => {
    expect(
      JSON.stringify(npmrcFacts("registry=https://user:SECRET@npm.acme.dev/")),
    ).not.toContain("SECRET");
  });

  test("reads a lone carriage return as a line break", () => {
    expect(
      npmrcFacts("save-exact=true\rregistry=https://npm.acme.dev/")
        .defaultOther,
    ).toBe(true);
  });

  test("reads a quoted key", () => {
    expect(npmrcFacts('"registry"=https://npm.acme.dev/').defaultOther).toBe(
      true,
    );
  });

  test("reads a key in single quotes that names a scope", () => {
    expect(
      npmrcFacts("'@acme:registry'=https://npm.acme.dev/").otherScopes,
    ).toEqual(["acme"]);
  });

  test("reads a registry[] key as the registry key", () => {
    expect(npmrcFacts("registry[]=https://npm.acme.dev/").defaultOther).toBe(
      true,
    );
  });

  test("reads a @scope:registry[] key as the scope key", () => {
    expect(
      npmrcFacts("@acme:registry[]=https://npm.acme.dev/").otherScopes,
    ).toEqual(["acme"]);
  });

  test("keeps another registry of an array even when a later element is public", () => {
    expect(
      npmrcFacts(
        "registry[]=https://npm.acme.dev/\nregistry[]=https://registry.npmjs.org/",
      ).defaultOther,
    ).toBe(true);
  });

  test("keeps another registry of a scope array even when a later element is public", () => {
    expect(
      npmrcFacts(
        "@acme:registry[]=https://npm.acme.dev/\n@acme:registry[]=https://registry.npmjs.org/",
      ).otherScopes,
    ).toEqual(["acme"]);
  });

  test("does not count a public registry[] key", () => {
    expect(
      npmrcFacts("registry[]=https://registry.npmjs.org/").defaultOther,
    ).toBe(false);
  });

  test("counts a line that names the registry but cannot be understood as another registry", () => {
    expect(
      npmrcFacts("Registry=https://registry.npmjs.org/").defaultOther,
    ).toBe(true);
  });

  test("counts a registry key without a value as another registry", () => {
    expect(npmrcFacts("registry").defaultOther).toBe(true);
  });

  test("counts an odd scope key that names the registry as another registry", () => {
    expect(npmrcFacts("acme:registry=https://npm.acme.dev/").defaultOther).toBe(
      true,
    );
  });

  test("does not count an auth line of a host as a registry setting", () => {
    expect(npmrcFacts("//registry.npmjs.org/:_authToken=x").defaultOther).toBe(
      false,
    );
  });

  test("ignores other keys", () => {
    expect(npmrcFacts("save-exact=true\nloglevel=warn")).toEqual(
      NO_REGISTRY_FACTS,
    );
  });
});

describe("bunfigFacts", () => {
  test("reads nothing from a file without install", () => {
    expect(bunfigFacts({ test: { coverage: true } })).toEqual(
      NO_REGISTRY_FACTS,
    );
  });

  test("does not count the public registry", () => {
    expect(
      bunfigFacts({ install: { registry: "https://registry.npmjs.org/" } })
        ?.defaultOther,
    ).toBe(false);
  });

  test("counts another registry as a string", () => {
    expect(
      bunfigFacts({ install: { registry: "https://npm.acme.dev/" } })
        ?.defaultOther,
    ).toBe(true);
  });

  test("counts another registry as a table with a url", () => {
    expect(
      bunfigFacts({
        install: { registry: { url: "https://npm.acme.dev/", token: "x" } },
      })?.defaultOther,
    ).toBe(true);
  });

  test("counts a table without a url as another registry", () => {
    expect(
      bunfigFacts({ install: { registry: { token: "x" } } })?.defaultOther,
    ).toBe(true);
  });

  test("does not count a table that points to the public registry", () => {
    expect(
      bunfigFacts({
        install: { registry: { url: "https://registry.npmjs.org/" } },
      })?.defaultOther,
    ).toBe(false);
  });

  test("reads a scope with and without the at sign", () => {
    expect(
      bunfigFacts({
        install: {
          scopes: {
            "@Acme": "https://npm.acme.dev/",
            other: { url: "https://x.example/", token: "t" },
          },
        },
      })?.otherScopes,
    ).toEqual(["acme", "other"]);
  });

  test("does not count a scope that points to the public registry", () => {
    expect(
      bunfigFacts({
        install: { scopes: { "@acme": "https://registry.npmjs.org/" } },
      })?.otherScopes,
    ).toEqual([]);
  });

  test("does not keep a token", () => {
    expect(
      JSON.stringify(
        bunfigFacts({
          install: { scopes: { "@a": { url: "https://x/", token: "SECRET" } } },
        }),
      ),
    ).not.toContain("SECRET");
  });

  test.each([
    ["a value that is not an object", 1],
    ["null", null],
    ["a list", []],
    ["an install that is not an object", { install: 3 }],
    ["scopes that are not an object", { install: { scopes: "x" } }],
  ])("cannot read %s", (_case, value) => {
    expect(bunfigFacts(value)).toBeUndefined();
  });
});

describe("yarnrcFacts", () => {
  test.each([
    ["an empty file", null],
    ["a file without a registry", { nodeLinker: "node-modules" }],
    [
      "the public registry",
      { npmRegistryServer: "https://registry.npmjs.org" },
    ],
    [
      "a scope without its own registry",
      { npmScopes: { acme: { npmAuthToken: "x" } } },
    ],
    [
      "a scope of the public registry",
      {
        npmScopes: {
          acme: { npmRegistryServer: "https://registry.npmjs.org/" },
        },
      },
    ],
  ])("reads no other registry from %s", (_case, value) => {
    expect(yarnrcFacts(value)).toEqual(NO_REGISTRY_FACTS);
  });

  test.each([
    ["a private host", "https://npm.acme.dev"],
    ["an environment variable", "${NPM_REGISTRY}"],
    ["a value that is not text", null],
  ])("counts %s as another registry", (_case, server) => {
    expect(yarnrcFacts({ npmRegistryServer: server })?.defaultOther).toBe(true);
  });

  test("reads the scopes that point to another registry", () => {
    const own = {
      npmRegistryServer: "https://npm.acme.dev",
      npmAuthToken: "x",
    };

    expect(yarnrcFacts({ npmScopes: { Acme: own, other: {} } })).toEqual({
      defaultOther: false,
      otherScopes: ["acme"],
    });
  });

  test.each([
    ["a value that is not a table", "x"],
    ["several documents", [{}, {}]],
    ["scopes that are not a table", { npmScopes: "acme" }],
    ["a scope that is not a table", { npmScopes: { acme: null } }],
  ])("cannot read %s", (_case, value) => {
    expect(yarnrcFacts(value)).toBeUndefined();
  });
});

describe("mergeRegistryFacts", () => {
  test("keeps another default registry from either side", () => {
    expect(
      mergeRegistryFacts(
        { defaultOther: false, otherScopes: [] },
        { defaultOther: true, otherScopes: [] },
      ).defaultOther,
    ).toBe(true);
  });

  test("joins the scopes without a duplicate", () => {
    expect(
      mergeRegistryFacts(
        { defaultOther: false, otherScopes: ["a", "b"] },
        { defaultOther: false, otherScopes: ["b", "c"] },
      ).otherScopes,
    ).toEqual(["a", "b", "c"]);
  });
});

describe("decideRegistry", () => {
  const OPEN: RegistryRules = {
    kind: "read",
    defaultOther: false,
    otherScopes: ["acme"],
  };

  test("sends a package of the public registry", () => {
    expect(decideRegistry(OPEN, "left-pad")).toBe("send");
  });

  test("sends a package of a scope that is not mapped", () => {
    expect(decideRegistry(OPEN, "@types/node")).toBe("send");
  });

  test("holds back a package of a scope that is mapped to another registry", () => {
    expect(decideRegistry(OPEN, "@acme/x")).toBe("other_registry");
  });

  test("compares the scope without regard to case", () => {
    expect(decideRegistry(OPEN, "@ACME/x")).toBe("other_registry");
  });

  test("holds back everything when the default registry is another one", () => {
    expect(
      decideRegistry({ ...OPEN, kind: "read", defaultOther: true }, "left-pad"),
    ).toBe("other_registry");
  });

  test("holds back everything when a configuration file could not be read", () => {
    expect(decideRegistry({ kind: "unreadable" }, "left-pad")).toBe(
      "config_unreadable",
    );
  });
});

describe("decideRegistryAcross", () => {
  const PUBLIC: RegistryRules = { kind: "read", ...NO_REGISTRY_FACTS };
  const PRIVATE: RegistryRules = {
    kind: "read",
    defaultOther: true,
    otherScopes: [],
  };
  const UNREADABLE: RegistryRules = { kind: "unreadable" };

  test.each([
    ["both are the public registry", PUBLIC, PUBLIC, "send"],
    ["both are another registry", PRIVATE, PRIVATE, "other_registry"],
    [
      "only the verified commit is another one",
      PRIVATE,
      PUBLIC,
      "registry_changed",
    ],
    [
      "only the start commit is another one",
      PUBLIC,
      PRIVATE,
      "registry_changed",
    ],
    [
      "the verified commit cannot be read",
      UNREADABLE,
      PUBLIC,
      "config_unreadable",
    ],
    [
      "the start commit cannot be read",
      PUBLIC,
      UNREADABLE,
      "config_unreadable",
    ],
    ["neither can be read", UNREADABLE, UNREADABLE, "config_unreadable"],
    [
      "one cannot be read and the other is another registry",
      UNREADABLE,
      PRIVATE,
      "config_unreadable",
    ],
  ] as const)("when %s", (_name, head, trusted, expected) => {
    expect(decideRegistryAcross(head, trusted, "left-pad")).toBe(expected);
  });
});
