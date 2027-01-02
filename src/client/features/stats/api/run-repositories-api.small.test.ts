import { afterEach, describe, expect, mock, spyOn, test } from "bun:test";

import { fetchRunRepositories } from "@/client/features/stats/api/run-repositories-api";
import { RequestFailure } from "@/client/lib/request-failure";

afterEach(() => {
  mock.restore();
});

// `fetch` を、決まった答えを返すものに替える。
function stubFetch(answer: Response) {
  return spyOn(globalThis, "fetch").mockImplementation(
    Object.assign(() => Promise.resolve(answer), {
      preconnect: globalThis.fetch.preconnect,
    }),
  );
}

describe("fetchRunRepositories", () => {
  test("returns the names", async () => {
    stubFetch(Response.json({ repositories: ["a/b"] }));

    expect(await fetchRunRepositories()).toEqual(["a/b"]);
  });

  test("throws a request failure for a status other than 200", async () => {
    stubFetch(new Response(null, { status: 500 }));

    const reason = await fetchRunRepositories().catch(
      (error: unknown) => error,
    );
    expect(reason).toBeInstanceOf(RequestFailure);
  });
});
