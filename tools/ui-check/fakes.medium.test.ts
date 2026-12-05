import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { repositoryOverridePath } from "./fake-gh";
import { type Fakes, writeFakes } from "./fakes";

let root: string;
let fakes: Fakes;

// 本物の git の代わりに、受け取った引数と設定のファイルを1行ずつ出すもの。包みの書き換えだけを確かめるため。
const ECHO_GIT = '#!/bin/sh\nprintf "%s\\n" "$@" "config=$GIT_CONFIG_GLOBAL"\n';

beforeEach(async () => {
  root = mkdtempSync(join(tmpdir(), "ui-check-fakes-"));
  const echo = join(root, "echo-git");
  writeFileSync(echo, ECHO_GIT);
  chmodSync(echo, 0o755);
  fakes = await writeFakes(join(root, "fakes"), echo);
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

async function run(command: string, args: readonly string[]): Promise<string> {
  const child = Bun.spawn([join(fakes.bin, command), ...args], {
    stdout: "pipe",
    stderr: "inherit",
  });
  return new Response(child.stdout).text();
}

async function exitCode(
  command: string,
  args: readonly string[],
): Promise<number> {
  const child = Bun.spawn([join(fakes.bin, command), ...args], {
    stdout: "ignore",
    stderr: "ignore",
  });
  return child.exited;
}

describe("git wrapper", () => {
  test("sends GitHub URLs to the local origins", async () => {
    const output = await run("git", [
      "ls-remote",
      "https://github.com/acme/store-web.git",
    ]);
    expect(output.split("\n")[1]).toBe(
      `file://${fakes.origins}/acme/store-web.git`,
    );
  });

  test("passes other arguments through unchanged", async () => {
    const args = ["-c", "credential.helper=", "commit", "-m", "a b 'c'"];
    const output = await run("git", args);
    expect(output.split("\n").slice(0, args.length)).toEqual(args);
  });

  test.each([
    ["an SSH remote", "git@github.com:acme/store-web.git"],
    ["a URL without .git", "https://github.com/acme/store-web"],
  ])("refuses other arguments that reach GitHub (%s)", async (_case, arg) => {
    expect(await exitCode("git", ["ls-remote", arg])).toBe(2);
  });

  test("reads the config of ui-check instead of the user's", async () => {
    const output = await run("git", ["status"]);
    expect(output.split("\n")[1]).toBe(`config=${fakes.gitConfig}`);
  });
});

describe("claude wrapper", () => {
  test("reports a login", async () => {
    const output = await run("claude", ["auth", "status", "--json"]);
    expect(JSON.parse(output).loggedIn).toBe(true);
  });
});

describe("gh wrapper", () => {
  test("answers the repositories found in the origins folder", async () => {
    mkdirSync(join(fakes.origins, "acme", "store-web.git"), {
      recursive: true,
    });

    const output = await run("gh", [
      "api",
      "graphql",
      "-f",
      "query=query { viewer { repositories(first: 100) { nodes { id } } } }",
    ]);

    expect(
      JSON.parse(output).data.viewer.repositories.nodes.map(
        (node: { nameWithOwner: string }) => node.nameWithOwner,
      ),
    ).toEqual(["acme/store-web"]);
  });

  test("answers the permission written in the override file", async () => {
    mkdirSync(join(fakes.origins, "acme", "store-web.git"), {
      recursive: true,
    });
    const override = repositoryOverridePath(fakes.ghState, "acme/store-web");
    mkdirSync(join(override, ".."), { recursive: true });
    writeFileSync(override, JSON.stringify({ viewerPermission: "READ" }));

    const output = await run("gh", [
      "api",
      "graphql",
      "-f",
      "query=query { viewer { repositories(first: 100) { nodes { id } } } }",
    ]);

    expect(
      JSON.parse(output).data.viewer.repositories.nodes.map(
        (node: { viewerPermission: string }) => node.viewerPermission,
      ),
    ).toEqual(["READ"]);
  });

  test("skips the folders that are still being built", async () => {
    mkdirSync(join(fakes.origins, ".work-1", "store-web.git"), {
      recursive: true,
    });

    const output = await run("gh", [
      "api",
      "graphql",
      "-f",
      "query=query { viewer { repositories(first: 100) { nodes { id } } } }",
    ]);

    expect(JSON.parse(output).data.viewer.repositories.nodes).toEqual([]);
  });
});
