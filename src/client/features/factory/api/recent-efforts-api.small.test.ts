import { afterEach, describe, expect, mock, spyOn, test } from "bun:test";

import { fetchRecentEfforts } from "@/client/features/factory/api/recent-efforts-api";

afterEach(() => {
  mock.restore();
});

// `fetch` を、決まった答えを返すものに替える。"network" は、通信が届かなかったことを表す。
function stubFetch(answer: Response | "network") {
  const stub = Object.assign(
    async (): Promise<Response> => {
      if (answer === "network") throw new TypeError("Failed to fetch");
      return answer;
    },
    { preconnect: globalThis.fetch.preconnect },
  );
  return spyOn(globalThis, "fetch").mockImplementation(stub);
}

describe("fetchRecentEfforts", () => {
  test("returns the efforts the server answered", async () => {
    const efforts = [{ model: "claude-opus-5-6", effort: "medium" }];
    stubFetch(Response.json({ efforts }));

    expect(await fetchRecentEfforts()).toEqual(efforts);
  });

  test("throws when the server fails", async () => {
    stubFetch(new Response(null, { status: 500 }));

    await expect(fetchRecentEfforts()).rejects.toThrow(
      "Failed to load the recent efforts",
    );
  });

  test("throws when the request does not reach the server", async () => {
    stubFetch("network");

    await expect(fetchRecentEfforts()).rejects.toThrow(
      "Failed to load the recent efforts",
    );
  });
});
