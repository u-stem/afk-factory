import { afterEach, describe, expect, mock, spyOn, test } from "bun:test";

import { fetchRunSandbox } from "@/client/features/work-items/api/run-sandbox-api";

afterEach(() => {
  mock.restore();
});

function stubFetch(answer: Response) {
  const stub = Object.assign(async () => answer, {
    preconnect: globalThis.fetch.preconnect,
  });
  return spyOn(globalThis, "fetch").mockImplementation(stub);
}

describe("fetchRunSandbox", () => {
  test("returns the state that the server answered", async () => {
    stubFetch(Response.json({ sandbox: { state: "stopped" } }));

    expect(await fetchRunSandbox("item-1")).toEqual({ state: "stopped" });
  });

  test("returns null when the run uses no sandbox", async () => {
    stubFetch(Response.json({ sandbox: null }));

    expect(await fetchRunSandbox("item-1")).toBeNull();
  });

  test.each([404, 500, 503])(
    "returns undefined when the server answers %d",
    async (status) => {
      stubFetch(Response.json({ error: "x" }, { status }));

      expect(await fetchRunSandbox("item-1")).toBeUndefined();
    },
  );

  test("does not let an id reach another path", async () => {
    const fetched = stubFetch(Response.json({ sandbox: null }));

    await fetchRunSandbox("../factory");

    expect(fetched.mock.calls[0]?.[0]).toBe(
      "/api/work-items/..%2Ffactory/sandbox",
    );
  });
});
