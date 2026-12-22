import { describe, expect, test } from "bun:test";

import type { TreeFileRead } from "@/server/application/ports/git-workspace";
import {
  MAX_REGISTRY_CONFIG_DIRS,
  readRegistryRules,
  REGISTRY_CONFIG_MAX_BYTES,
} from "@/server/application/read-registry-rules";

const HEAD = "a".repeat(40);

type Files = Readonly<Record<string, string | TreeFileRead | Error>>;

// パスから結果への表で、`readTreeFile` を差し替える。表にないパスは、ファイルがない。文字列は、普通のファイルの中身。Error なら、git が失敗する。
function setUp(files: Files) {
  const reads: { path: string; maxBytes: number }[] = [];
  const logged: string[] = [];
  const deps = {
    git: {
      readTreeFile: async (
        _repository: string,
        sha: string,
        path: string,
        maxBytes: number,
      ): Promise<TreeFileRead> => {
        reads.push({ path: `${sha.slice(0, 1)}:${path}`, maxBytes });
        const file = files[path];
        if (file instanceof Error) throw file;
        if (file === undefined) return { kind: "absent" };
        return typeof file === "string" ? { kind: "text", text: file } : file;
      },
    },
    parseToml: (text: string): unknown => Bun.TOML.parse(text),
    parseYaml: (text: string): unknown => Bun.YAML.parse(text),
    logError: (message: string) => {
      logged.push(message);
    },
  };
  return { deps, reads, logged };
}

function rules(files: Files, directories: readonly string[] = []) {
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

  test("reads the files at the repository root at the given commit", async () => {
    const { result, reads } = rules({});

    await result;

    expect(reads.map((read) => read.path)).toEqual([
      "a:.npmrc",
      "a:bunfig.toml",
      "a:.yarnrc.yml",
    ]);
  });

  test("asks for at most the size cap in bytes", async () => {
    const { result, reads } = rules({});

    await result;

    expect(reads.map((read) => read.maxBytes)).toEqual([
      REGISTRY_CONFIG_MAX_BYTES,
      REGISTRY_CONFIG_MAX_BYTES,
      REGISTRY_CONFIG_MAX_BYTES,
    ]);
  });

  test("reads every directory from the root down to a package.json, once", async () => {
    const { result, reads } = rules({}, [
      "apps/web",
      "apps/web",
      "",
      "apps/api",
    ]);

    await result;

    expect(reads.map((read) => read.path)).toEqual([
      "a:.npmrc",
      "a:bunfig.toml",
      "a:.yarnrc.yml",
      "a:apps/.npmrc",
      "a:apps/bunfig.toml",
      "a:apps/.yarnrc.yml",
      "a:apps/web/.npmrc",
      "a:apps/web/bunfig.toml",
      "a:apps/web/.yarnrc.yml",
      "a:apps/api/.npmrc",
      "a:apps/api/bunfig.toml",
      "a:apps/api/.yarnrc.yml",
    ]);
  });

  test("reads the settings of a parent directory", async () => {
    const { result } = rules(
      { "frontend/.npmrc": "registry=https://npm.private.example/" },
      ["frontend/packages/ui"],
    );

    expect(await result).toMatchObject({ defaultOther: true });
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

  test("reads another default registry and a scope from .yarnrc.yml", async () => {
    const { result } = rules({
      ".yarnrc.yml":
        'npmRegistryServer: "https://npm.acme.dev/"\nnpmScopes:\n  acme:\n    npmRegistryServer: "https://npm.acme.dev/"',
    });

    expect(await result).toEqual({
      kind: "read",
      defaultOther: true,
      otherScopes: ["acme"],
    });
  });

  test("reads a .yarnrc.yml in a directory as YAML", async () => {
    const { result } = rules(
      {
        "apps/web/.yarnrc.yml":
          'npmRegistryServer: "https://npm.acme.dev/"\nnpmScopes:\n  acme:\n    npmRegistryServer: "https://npm.acme.dev/"',
      },
      ["apps/web"],
    );

    expect(await result).toEqual({
      kind: "read",
      defaultOther: true,
      otherScopes: ["acme"],
    });
  });

  test("reads nothing special from a .yarnrc.yml that is empty", async () => {
    const { result } = rules({ ".yarnrc.yml": "# nothing\n" });

    expect(await result).toMatchObject({ kind: "read", defaultOther: false });
  });

  test("cannot be read when .yarnrc.yml is not YAML, and logs it", async () => {
    const { result, logged } = rules({ ".yarnrc.yml": "npmScopes: [" });

    expect([await result, logged]).toEqual([
      { kind: "unreadable" },
      ["Failed to parse .yarnrc.yml in acme/api for the dependency check:"],
    ]);
  });

  test("cannot be read when .yarnrc.yml has scopes that are not a table", async () => {
    const { result } = rules({ ".yarnrc.yml": "npmScopes: acme" });

    expect(await result).toEqual({ kind: "unreadable" });
  });

  test("cannot be read when .yarnrc.yml is not a regular file", async () => {
    const { result } = rules({ ".yarnrc.yml": { kind: "not_regular" } });

    expect(await result).toEqual({ kind: "unreadable" });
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

  test("does not keep an auth token", async () => {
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

  test.each([
    ["a symbolic link or submodule", { kind: "not_regular" }],
    ["a file over the size cap", { kind: "too_large" }],
    ["a binary file", { kind: "binary" }],
  ] as const)(
    "cannot be read when .npmrc is %s, and does not log it",
    async (_case, file) => {
      const { result, logged } = rules({ ".npmrc": file });

      expect([await result, logged]).toEqual([{ kind: "unreadable" }, []]);
    },
  );

  test("cannot be read when bunfig.toml is not a regular file", async () => {
    const { result } = rules({ "bunfig.toml": { kind: "not_regular" } });

    expect(await result).toEqual({ kind: "unreadable" });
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

  test("cannot be read when a parent directory has a symbolic link", async () => {
    const { result } = rules({ "apps/.npmrc": { kind: "not_regular" } }, [
      "apps/web",
    ]);

    expect(await result).toEqual({ kind: "unreadable" });
  });

  test("reads as many directories as the cap allows", async () => {
    // 直下を数えて、上限ちょうどのフォルダ。
    const directory = Array.from(
      { length: MAX_REGISTRY_CONFIG_DIRS - 1 },
      (_, i) => `d${i}`,
    ).join("/");
    const { result } = rules({}, [directory]);

    expect(await result).toMatchObject({ kind: "read" });
  });

  test("cannot be read when the directories are over the cap, and reads nothing", async () => {
    const directory = Array.from(
      { length: MAX_REGISTRY_CONFIG_DIRS },
      (_, i) => `d${i}`,
    ).join("/");
    const { result, reads } = rules({}, [directory]);

    expect([await result, reads]).toEqual([{ kind: "unreadable" }, []]);
  });

  test("counts the directories of several package.json files together", async () => {
    const directories = Array.from(
      { length: MAX_REGISTRY_CONFIG_DIRS },
      (_, i) => `p${i}`,
    );
    const { result } = rules({}, directories);

    expect(await result).toEqual({ kind: "unreadable" });
  });
});
