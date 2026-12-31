import { afterEach, describe, expect, mock, spyOn, test } from "bun:test";

import {
  clearPushTarget,
  fetchPushKey,
  savePushTarget,
} from "@/client/features/phones/api/phone-notifications-api";
import { apiChanges } from "@/client/lib/api-fetch";

afterEach(() => {
  mock.restore();
});

const TARGET = {
  endpoint: "https://web.push.apple.com/a",
  p256dh: "public",
  auth: "auth",
};

// `fetch` を、決まった答えを返すものに替え、送った要求を記録する。"network" は、通信が届かなかったことを表す。
function stubFetch(answer: Response | "network") {
  const sent: unknown[] = [];
  const stub = Object.assign(
    async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
      sent.push([
        init?.method,
        input instanceof Request ? input.url : input.toString(),
        typeof init?.body === "string" ? JSON.parse(init.body) : null,
      ]);
      if (answer === "network") throw new TypeError("Failed to fetch");
      return answer;
    },
    { preconnect: globalThis.fetch.preconnect },
  );
  spyOn(globalThis, "fetch").mockImplementation(stub);
  return sent;
}

describe("fetchPushKey", () => {
  test("reads the key of the Mac", async () => {
    stubFetch(Response.json({ publicKey: "key" }));

    expect(await fetchPushKey()).toBe("key");
  });

  test("gives nothing when the Mac does not answer", async () => {
    stubFetch("network");

    expect(await fetchPushKey()).toBeNull();
  });
});

describe("savePushTarget", () => {
  test("sends the address with the wish for a trial", async () => {
    const sent = stubFetch(Response.json({ delivered: true }));
    await savePushTarget(TARGET, true);

    expect(sent).toEqual([
      ["PUT", "/api/phone/notifications", { ...TARGET, trial: true }],
    ]);
  });

  test.each<[string, Response | "network", string]>([
    ["took it", Response.json({ delivered: true }), "ok"],
    [
      "could not deliver the trial",
      Response.json({ delivered: false }),
      "undelivered",
    ],
    [
      "refused the address",
      Response.json({ errors: [] }, { status: 400 }),
      "refused",
    ],
    ["failed", new Response(null, { status: 500 }), "unreachable"],
    ["did not answer", "network", "unreachable"],
  ])("tells when the Mac %s", async (_case, answer, result) => {
    stubFetch(answer);

    expect(await savePushTarget(TARGET, true)).toEqual(
      expect.stringMatching(`^${result}$`),
    );
  });
});

describe("what the phone sends by itself", () => {
  test.each([
    ["saving the address", () => savePushTarget(TARGET, false)],
    ["clearing the address", () => clearPushTarget()],
  ])("%s does not count as a change", async (_name, send) => {
    stubFetch(Response.json({ delivered: true }));
    const before = apiChanges();
    await send();

    expect(apiChanges()).toBe(before);
  });
});

describe("clearPushTarget", () => {
  test("asks the Mac to forget the address", async () => {
    const sent = stubFetch(new Response(null, { status: 204 }));
    await clearPushTarget();

    expect(sent).toEqual([["DELETE", "/api/phone/notifications", null]]);
  });

  test("does not throw when the Mac does not answer", async () => {
    stubFetch("network");

    expect(await clearPushTarget()).toBeUndefined();
  });
});
