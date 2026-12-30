import { describe, expect, test } from "bun:test";

import type { hc, InferResponseType } from "hono/client";

import type { Transport } from "@/cli/client";
import { readDocker } from "@/cli/service/docker-probe";
import { DOCKER_PROBLEMS } from "@/cli/service/host";
import type { AppType } from "@/server/presentation/api";

type DockerRoute = ReturnType<typeof hc<AppType>>["api"]["docker"]["$get"];

// サーバーの答えの型から作る。サーバーが準備の不足を増やすか減らすと、型が合わなくなる。
const SERVER_PROBLEMS: Readonly<
  Record<NonNullable<InferResponseType<DockerRoute, 200>["problem"]>, true>
> = {
  docker_not_ready: true,
  docker_login_missing: true,
  docker_github_login: true,
};

const answering =
  (body: unknown, status = 200): Transport =>
  async () =>
    Response.json(body, { status });

const view = {
  installed: true,
  version: "0.57.0",
  sandboxes: [],
  diskBytes: null,
};

describe("readDocker", () => {
  test("knows every problem that the server answers", () => {
    expect(DOCKER_PROBLEMS.toSorted()).toEqual(
      expect.arrayContaining(Object.keys(SERVER_PROBLEMS)),
    );
  });

  test("asks the server on the port of this Mac", async () => {
    const asked: unknown[] = [];

    await readDocker(23999, async (input) => {
      asked.push(input);
      return Response.json({});
    });

    expect(asked).toEqual(["http://127.0.0.1:23999/api/docker"]);
  });

  test("tells whether the tool is there, and what is missing", async () => {
    const answer = await readDocker(
      23500,
      answering({ ...view, problem: "docker_login_missing" }),
    );

    expect(answer).toEqual({
      installed: true,
      problem: "docker_login_missing",
    });
  });

  test.each([
    ["a problem that this version does not know", { ...view, problem: "new" }],
    ["another shape", { hello: true }],
  ])("gives nothing for %s", async (_case, body) => {
    expect(await readDocker(23500, answering(body))).toBeUndefined();
  });

  test("gives nothing when an old server does not have the route", async () => {
    const refusing = answering({ error: "Not Found" }, 404);

    expect(await readDocker(23500, refusing)).toBeUndefined();
  });

  test("gives nothing when no server answers", async () => {
    expect(
      await readDocker(23500, () => Promise.reject(new Error("refused"))),
    ).toBeUndefined();
  });
});
