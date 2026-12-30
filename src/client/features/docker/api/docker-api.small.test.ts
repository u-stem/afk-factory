import { afterEach, describe, expect, mock, spyOn, test } from "bun:test";

import { fetchDockerOverview } from "@/client/features/docker/api/docker-api";

afterEach(() => {
  mock.restore();
});

// `fetch` を、決まった答えを返すものに替える。
function stubFetch(answer: Response) {
  const stub = Object.assign(async () => answer, {
    preconnect: globalThis.fetch.preconnect,
  });
  spyOn(globalThis, "fetch").mockImplementation(stub);
}

describe("fetchDockerOverview", () => {
  test("returns what the server answered", async () => {
    const overview = {
      installed: true,
      version: "0.57.0",
      problem: null,
      sandboxes: [],
      diskBytes: 5_100_000_000,
    };
    stubFetch(Response.json(overview));

    expect(await fetchDockerOverview()).toEqual(overview);
  });

  test("returns undefined when the server fails", async () => {
    stubFetch(new Response(null, { status: 500 }));

    expect(await fetchDockerOverview()).toBeUndefined();
  });
});
