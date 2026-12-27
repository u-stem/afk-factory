import { afterEach, describe, expect, mock, spyOn, test } from "bun:test";

import {
  allowPhone,
  fetchPhones,
  type PhonesView,
  refusePhone,
  removePhone,
  startRegistration,
  stopRegistration,
} from "@/client/features/phones/api/phones-api";

afterEach(() => {
  mock.restore();
});

const VIEW: PhonesView = {
  phones: [],
  registration: null,
  tunnel: { kind: "missing", host: null, serveCommand: null },
};

// `fetch` を、決まった答えを返すものに替え、呼ばれた方法とパスを記録する。"network" は、通信が届かなかったことを表す。
function stubFetch(answer: Response | "network") {
  const calls: string[] = [];
  const stub = Object.assign(
    async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
      const url = input instanceof Request ? input.url : String(input);
      calls.push(`${init?.method ?? "GET"} ${url}`);
      if (answer === "network") throw new TypeError("Failed to fetch");
      return answer;
    },
    { preconnect: globalThis.fetch.preconnect },
  );
  spyOn(globalThis, "fetch").mockImplementation(stub);
  return calls;
}

describe("fetchPhones", () => {
  test("reads the phones", async () => {
    stubFetch(Response.json(VIEW));

    expect(await fetchPhones()).toEqual(VIEW);
  });

  test("is null when the server fails", async () => {
    stubFetch(new Response(null, { status: 500 }));

    expect(await fetchPhones()).toBeNull();
  });
});

describe("the operations", () => {
  test.each<[string, () => Promise<boolean>, string]>([
    ["start", startRegistration, "POST /api/phones/registration"],
    ["stop", stopRegistration, "DELETE /api/phones/registration"],
    [
      "allow",
      () => allowPhone("r1"),
      "POST /api/phones/registration/requests/r1/allow",
    ],
    [
      "refuse",
      () => refusePhone("r1"),
      "DELETE /api/phones/registration/requests/r1",
    ],
    ["remove", () => removePhone("p1"), "DELETE /api/phones/p1"],
  ])("%s calls its route", async (_case, send, call) => {
    const calls = stubFetch(new Response(null, { status: 204 }));

    expect([await send(), calls]).toEqual([true, [call]]);
  });

  test.each<[string, Response | "network"]>([
    ["is refused", new Response(null, { status: 409 })],
    ["does not arrive", "network"],
  ])("answers false when it %s", async (_case, answer) => {
    stubFetch(answer);

    expect(await startRegistration()).toBe(false);
  });
});
