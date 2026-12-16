import { describe, expect, test } from "bun:test";

import {
  MAX_REGISTRY_CONFIG_DIRS,
  readRegistryRules,
  REGISTRY_CONFIG_MAX_BYTES,
} from "@/server/application/read-registry-rules";

const HEAD = "a".repeat(40);

// パスから中身への表で、`readFile` を差し替える。表にないパスは、ファイルがない。値が Error なら、git が失敗する。
function setUp(files: Readonly<Record<string, string | Error>>) {
  const reads: string[] = [];
  const logged: string[] = [];
  const deps = {
    git: {
      readFile: async (_repository: string, sha: string, path: string) => {
        reads.push(`${sha.slice(0, 1)}:${path}`);
        const file = files[path];
        if (file instanceof Error) throw file;
        return file;
      },
    },
    parseToml: (text: string) => Bun.TOML.parse(text),
    logError: (message: string) => {
      logged.push(message);
    },
  };
  return { deps, reads, logged };
}

function rules(
  files: Readonly<Record<string, string | Error>>,
  directories: readonly string[] = [],
) {
  const { deps, reads, logged } = setUp(files);
  return {
    result: readRegistryRules(deps, "acme/api", HEAD, directories),
    reads,
    logged,
  };
}

describe("readRegistryRules", () => {
  test("reads nothing special when there are no configuration files", async () => {
    expect(await rules({}).result).toEqual({
      kind: "read",
      defaultOther: false,
      otherScopes: [],
    });
  });

  test("reads both files at the repository root at the given commit", async () => {
    const { result, reads } = rules({});

    await result;

    expect(reads).toEqual(["a:.npmrc", "a:bunfig.toml"]);
  });

  test("reads the files of each directory once", async () => {
    const { result, reads } = rules({}, ["apps/web", "apps/web", ""]);

    await result;

    expect(reads).toEqual([
      "a:.npmrc",
      "a:bunfig.toml",
      "a:apps/web/.npmrc",
      "a:apps/web/bunfig.toml",
    ]);
  });

  test("reads the scope of another registry from .npmrc", async () => {
    const { result } = rules({
      ".npmrc": "@acme:registry=https://npm.acme.dev/",
    });

    expect(await result).toMatchObject({ otherScopes: ["acme"] });
  });

  test("reads another default registry from bunfig.toml", async () => {
    const { result } = rules({
      "bunfig.toml": '[install]\nregistry = "https://npm.acme.dev/"',
    });

    expect(await result).toMatchObject({ defaultOther: true });
  });

  test("reads the scope of another registry from bunfig.toml", async () => {
    const { result } = rules({
      "bunfig.toml":
        '[install.scopes]\n"@acme" = { url = "https://npm.acme.dev/", token = "x" }',
    });

    expect(await result).toMatchObject({ otherScopes: ["acme"] });
  });

  test("joins the facts of the root and of a directory", async () => {
    const { result } = rules(
      {
        ".npmrc": "@a:registry=https://a.example/",
        "apps/web/.npmrc": "@b:registry=https://b.example/",
      },
      ["apps/web"],
    );

    expect(await result).toMatchObject({ otherScopes: ["a", "b"] });
  });

  test("keeps the public registry as the default", async () => {
    const { result } = rules({
      ".npmrc":
        "registry=https://registry.npmjs.org/\n//registry.npmjs.org/:_authToken=SECRET",
    });

    expect(JSON.stringify(await result)).not.toContain("SECRET");
  });

  test("cannot be read when git fails and logs it", async () => {
    const { result, logged } = rules({ ".npmrc": new Error("git failed") });

    expect([await result, logged]).toEqual([
      { kind: "unreadable" },
      ["Failed to read .npmrc in acme/api for the dependency check:"],
    ]);
  });

  test("cannot be read when a file is over the size cap, and does not log it", async () => {
    const { result, logged } = rules({
      ".npmrc": "#".repeat(REGISTRY_CONFIG_MAX_BYTES + 1),
    });

    expect([await result, logged]).toEqual([{ kind: "unreadable" }, []]);
  });

  test("cannot be read when bunfig.toml is not TOML, and logs it", async () => {
    const { result, logged } = rules({ "bunfig.toml": "[[[bad" });

    expect([await result, logged]).toEqual([
      { kind: "unreadable" },
      ["Failed to parse bunfig.toml in acme/api for the dependency check:"],
    ]);
  });

  test("cannot be read when bunfig.toml has an install that is not a table", async () => {
    const { result } = rules({ "bunfig.toml": "install = 3" });

    expect(await result).toEqual({ kind: "unreadable" });
  });

  test("cannot be read when a package.json directory has a broken file", async () => {
    const { result } = rules({ "apps/web/bunfig.toml": "[[[bad" }, [
      "apps/web",
    ]);

    expect(await result).toEqual({ kind: "unreadable" });
  });

  test("cannot be read when there are more directories than the cap", async () => {
    const directories = Array.from(
      { length: MAX_REGISTRY_CONFIG_DIRS },
      (_, i) => `p${i}`,
    );
    const { result, reads } = rules({}, directories);

    expect([await result, reads]).toEqual([{ kind: "unreadable" }, []]);
  });
});
