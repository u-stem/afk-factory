import { describe, expect, test } from "bun:test";

import {
  preparationTextOf,
  sandboxFactsOf,
  sandboxStateTextOf,
} from "@/client/features/docker/lib/docker-text";
import type { DockerOverview } from "@/shared/api-types";

const READY: DockerOverview = {
  installed: true,
  version: "0.57.0",
  problem: null,
  sandboxes: [],
  diskBytes: 5_100_000_000,
};

describe("preparationTextOf", () => {
  test("shows the version and both logins when nothing is missing", () => {
    expect(preparationTextOf(READY)).toEqual({
      tool: "0.57.0",
      dockerLogin: "ログイン済み",
      claudeLogin: "ログイン済み",
      hasGithubLogin: false,
      lacks: false,
    });
  });

  test("shows a login of GitHub that the user has to remove", () => {
    expect(
      preparationTextOf({ ...READY, problem: "docker_github_login" }),
    ).toEqual({
      tool: "0.57.0",
      dockerLogin: "ログイン済み",
      claudeLogin: "ログイン済み",
      hasGithubLogin: true,
      lacks: true,
    });
  });

  test.each([
    [
      "the tool",
      {
        ...READY,
        installed: false,
        version: null,
        problem: "docker_not_ready",
      },
      ["見つかりません", "未確認", "未確認"],
    ],
    [
      "what the tool lacks, which does not answer",
      { ...READY, version: null, problem: "docker_not_ready" },
      ["確認できません", "確認できません", "未確認"],
    ],
    [
      "the login to Docker",
      { ...READY, problem: "docker_not_ready" },
      ["0.57.0", "確認できません", "未確認"],
    ],
    [
      "the login of Claude",
      { ...READY, problem: "docker_login_missing" },
      ["0.57.0", "ログイン済み", "未ログイン"],
    ],
  ] as const)(
    "tells that the user has to prepare %s",
    (_case, seen, [tool, dockerLogin, claudeLogin]) => {
      expect(preparationTextOf(seen)).toEqual({
        tool,
        dockerLogin,
        claudeLogin,
        hasGithubLogin: false,
        lacks: true,
      });
    },
  );

  test.each([
    ["reading", "確認中"],
    ["unreadable", "確認できません"],
  ] as const)("claims nothing while it is %s", (seen, text) => {
    expect(preparationTextOf(seen)).toEqual({
      tool: text,
      dockerLogin: text,
      claudeLogin: text,
      hasGithubLogin: false,
      lacks: false,
    });
  });
});

describe("sandboxStateTextOf", () => {
  test.each([
    [{ state: "stopped" }, "停止中"],
    [null, "確認できません"],
  ] as const)("tells %j as %s", (sandbox, text) => {
    expect(sandboxStateTextOf({ sandbox })).toBe(text);
  });
});

describe("sandboxFactsOf", () => {
  const workItem = { id: "item-1", number: 1, title: "Add a form" };
  const memory = { used: 3_200_000_000, total: 8_600_000_000 };

  test("shows the memory and the disk of a running VM", () => {
    const usage = { memory, containers: [], omittedContainers: 0 };

    expect(
      sandboxFactsOf({
        id: "run-1",
        workItem,
        sandbox: { state: "running", usage },
        diskBytes: 1_200_000_000,
      }),
    ).toEqual(["メモリ 3.2 GB / 8.6 GB", "ディスク 1.2 GB"]);
  });

  test.each([
    ["the inside is unreadable", { state: "running", usage: null }],
    ["the VM is being made", { state: "making" }],
    ["the state is unreadable", null],
  ] as const)("shows nothing when %s", (_case, sandbox) => {
    expect(
      sandboxFactsOf({ id: "run-1", workItem, sandbox, diskBytes: null }),
    ).toEqual([]);
  });
});
