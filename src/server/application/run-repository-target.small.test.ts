import { describe, expect, test } from "bun:test";

import type {
  FoundRepository,
  GithubAnswer,
} from "@/server/application/ports/github-repositories";
import { checkPushNameRepository } from "@/server/application/run-repository-target";
import type { GithubRepository } from "@/server/domain/repository-access";

function repository(githubId: string): GithubRepository {
  return {
    githubId,
    fullName: "acme/web",
    isPrivate: false,
    isArchived: false,
    permission: "WRITE",
    owner: { kind: "user", login: "me" },
  };
}

// 名前で引くと、決まった答えを返す GitHub。引いた名前を覚える。
function setUp(answer: GithubAnswer<FoundRepository>) {
  const asked: string[] = [];
  const github = {
    findByName: async (fullName: string) => {
      asked.push(fullName);
      return answer;
    },
  };
  return { github, asked };
}

const FOUND = (githubId: string): GithubAnswer<FoundRepository> => ({
  ok: true,
  value: { viewerLogin: "me", repository: repository(githubId) },
});

describe("checkPushNameRepository", () => {
  test("asks GitHub for the name of the run", async () => {
    const { github, asked } = setUp(FOUND("R_1"));

    await checkPushNameRepository(github, "acme/old-web", "R_1");

    expect(asked).toEqual(["acme/old-web"]);
  });

  test("says same when the name points at the checked repository", async () => {
    const { github } = setUp(FOUND("R_1"));

    expect(await checkPushNameRepository(github, "acme/web", "R_1")).toEqual({
      kind: "same",
    });
  });

  test("says different when the name points at another repository", async () => {
    const { github } = setUp(FOUND("R_2"));

    expect(await checkPushNameRepository(github, "acme/web", "R_1")).toEqual({
      kind: "different",
    });
  });

  test("says different when the name points at nothing", async () => {
    const { github } = setUp({
      ok: true,
      value: { viewerLogin: "me", repository: null },
    });

    expect(await checkPushNameRepository(github, "acme/web", "R_1")).toEqual({
      kind: "different",
    });
  });

  test("says different when the checked repository has no ID", async () => {
    const { github } = setUp(FOUND("R_1"));

    expect(await checkPushNameRepository(github, "acme/web", null)).toEqual({
      kind: "different",
    });
  });

  test("returns the failure when GitHub cannot be asked", async () => {
    const { github } = setUp({ ok: false, failure: "gh_network" });

    expect(await checkPushNameRepository(github, "acme/web", "R_1")).toEqual({
      kind: "failed",
      failure: "gh_network",
    });
  });
});
