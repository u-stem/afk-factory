import { afterEach, describe, expect, mock, spyOn, test } from "bun:test";

import {
  addSavedFilter,
  changeSavedFilter,
  deleteSavedFilter,
  fetchSavedFilters,
} from "@/client/features/work-items/api/saved-filters-api";
import { RequestFailure } from "@/client/lib/request-failure";

const BUGS = [{ field: "kind", values: ["bug"] }] as const;
const TAKEN = { errors: [{ field: "name", code: "name_taken" }] };

afterEach(() => {
  mock.restore();
});

// `fetch` を、決まった答えを返すものに替える。"network" は、通信が届かなかったことを表す。
function stubFetch(status: number | "network", body?: unknown) {
  const stub = Object.assign(
    async (): Promise<Response> => {
      if (status === "network") throw new TypeError("Failed to fetch");
      return body === undefined
        ? new Response(null, { status })
        : Response.json(body, { status });
    },
    { preconnect: globalThis.fetch.preconnect },
  );
  return spyOn(globalThis, "fetch").mockImplementation(stub);
}

describe("fetchSavedFilters", () => {
  test("leaves out the conditions that this screen does not know", async () => {
    stubFetch(200, {
      filters: [
        { id: "f-1", name: "Bugs", filter: [...BUGS, { field: "color" }] },
        { id: "f-2", name: "Broken", filter: null },
      ],
    });

    expect(await fetchSavedFilters()).toEqual([
      { id: "f-1", name: "Bugs", filter: BUGS },
      { id: "f-2", name: "Broken", filter: [] },
    ]);
  });

  test("throws for a 500", async () => {
    stubFetch(500);

    await expect(fetchSavedFilters()).rejects.toBeInstanceOf(RequestFailure);
  });
});

const CALLS = {
  add: () => addSavedFilter({ name: "Bugs", filter: BUGS }),
  change: () => changeSavedFilter("f-1", { name: "Bugs" }),
  delete: () => deleteSavedFilter("f-1"),
} as const;

test.each([
  ["add", 201, { id: "f-1" }, { ok: true, id: "f-1" }],
  ["add", 400, TAKEN, { ok: false, reason: "invalid", ...TAKEN }],
  ["add", 409, TAKEN, { ok: false, reason: "invalid", ...TAKEN }],
  ["add", 500, undefined, { ok: false, reason: "server" }],
  ["add", "network", undefined, { ok: false, reason: "network" }],
  ["change", 204, undefined, { ok: true }],
  ["change", 404, undefined, { ok: false, reason: "not_found" }],
  ["change", 409, TAKEN, { ok: false, reason: "invalid", ...TAKEN }],
  ["delete", 204, undefined, { ok: true }],
  ["delete", 404, undefined, { ok: false, reason: "not_found" }],
] as const)("%s reads a %p", async (name, status, body, expected) => {
  stubFetch(status, body);

  expect<unknown>(await CALLS[name]()).toEqual(expected);
});

test("sends the conditions with the name", async () => {
  const fetch = stubFetch(201, { id: "f-1" });

  await CALLS.add();

  expect(fetch.mock.calls[0]?.[1]?.body).toBe(
    JSON.stringify({ name: "Bugs", filter: BUGS }),
  );
});
