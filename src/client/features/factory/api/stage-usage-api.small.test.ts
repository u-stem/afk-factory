import { afterEach, describe, expect, mock, spyOn, test } from "bun:test";

import { fetchStageUsage } from "@/client/features/factory/api/stage-usage-api";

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

describe("fetchStageUsage", () => {
  test("returns the usage the server answered", async () => {
    const stages = { requirements: null };
    stubFetch(Response.json({ stages }));

    expect(await fetchStageUsage()).toMatchObject(stages);
  });

  test("throws when the server fails", async () => {
    stubFetch(new Response(null, { status: 500 }));

    await expect(fetchStageUsage()).rejects.toThrow(
      "Failed to load the stage usage",
    );
  });

  test("throws when the request does not reach the server", async () => {
    stubFetch("network");

    await expect(fetchStageUsage()).rejects.toThrow(
      "Failed to load the stage usage",
    );
  });
});
