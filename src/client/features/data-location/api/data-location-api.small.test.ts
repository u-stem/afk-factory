import { afterEach, describe, expect, mock, spyOn, test } from "bun:test";

import {
  fetchDataLocation,
  fetchWorkspaceBytes,
} from "@/client/features/data-location/api/data-location-api";

afterEach(() => {
  mock.restore();
});

const LOCATION = {
  database: { path: "/data/afktory.db", bytes: 2_200_000 },
  workspace: { path: "/data", lastBytes: 3_300_000_000 },
  freeBytes: 418_000_000_000,
  canceledWorkAt: [],
};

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

describe("fetchDataLocation", () => {
  test("returns the location the server answered", async () => {
    stubFetch(Response.json(LOCATION));

    expect(await fetchDataLocation()).toEqual(LOCATION);
  });

  test("returns null when the server fails", async () => {
    stubFetch(new Response(null, { status: 500 }));

    expect(await fetchDataLocation()).toBeNull();
  });

  test("returns null when the request does not reach the server", async () => {
    stubFetch("network");

    expect(await fetchDataLocation()).toBeNull();
  });
});

describe("fetchWorkspaceBytes", () => {
  test("returns the bytes the server measured", async () => {
    stubFetch(Response.json({ workspaceBytes: 4_400_000_000 }));

    expect(await fetchWorkspaceBytes(new AbortController().signal)).toBe(
      4_400_000_000,
    );
  });

  test("returns null when the server could not measure", async () => {
    stubFetch(Response.json({ workspaceBytes: null }));

    expect(await fetchWorkspaceBytes(new AbortController().signal)).toBeNull();
  });

  test("returns null when the server fails", async () => {
    stubFetch(new Response(null, { status: 500 }));

    expect(await fetchWorkspaceBytes(new AbortController().signal)).toBeNull();
  });

  test("returns null when the request does not reach the server", async () => {
    stubFetch("network");

    expect(await fetchWorkspaceBytes(new AbortController().signal)).toBeNull();
  });
});
