import { afterEach, describe, expect, mock, spyOn, test } from "bun:test";

import {
  askForRegistration,
  collectKey,
  takeOverKey,
} from "@/client/features/sign-in/api/phone-sign-in-api";

afterEach(() => {
  mock.restore();
});

const REQUEST = { id: "r1", secret: "s1", number: "4821" };

// `fetch` を、決まった答えを返すものに替え、送った本文を記録する。"network" は、通信が届かなかったことを表す。
function stubFetch(answer: Response | "network") {
  const bodies: unknown[] = [];
  const stub = Object.assign(
    async (
      _input: RequestInfo | URL,
      init?: RequestInit,
    ): Promise<Response> => {
      if (typeof init?.body === "string") bodies.push(JSON.parse(init.body));
      if (answer === "network") throw new TypeError("Failed to fetch");
      return answer;
    },
    { preconnect: globalThis.fetch.preconnect },
  );
  spyOn(globalThis, "fetch").mockImplementation(stub);
  return bodies;
}

describe("takeOverKey", () => {
  test("takes the key that Safari left", async () => {
    stubFetch(Response.json({ key: "k" }));

    expect(await takeOverKey()).toBe("k");
  });

  test.each<[string, Response | "network"]>([
    ["Safari left nothing", Response.json({ key: null })],
    ["the Mac refuses", Response.json({}, { status: 403 })],
    ["the Mac does not answer", "network"],
    ["the answer is broken", new Response("not json")],
  ])("gives nothing when %s", async (_case, answer) => {
    stubFetch(answer);

    expect(await takeOverKey()).toBeNull();
  });
});

describe("askForRegistration", () => {
  test("tells the name of the device and gets a number", async () => {
    const bodies = stubFetch(Response.json(REQUEST, { status: 201 }));

    expect([await askForRegistration("iPhone"), bodies]).toEqual([
      REQUEST,
      [{ name: "iPhone" }],
    ]);
  });

  test.each<[string, Response | "network", string]>([
    [
      "is closed",
      Response.json({ error: "closed" }, { status: 409 }),
      "closed",
    ],
    ["is full", Response.json({ error: "full" }, { status: 409 }), "full"],
    ["tells no reason", new Response("not json", { status: 409 }), "closed"],
    ["does not arrive", "network", "unreachable"],
    [
      "has a broken body",
      new Response("not json", { status: 201 }),
      "unreachable",
    ],
  ])("tells why when it %s", async (_case, answer, reason) => {
    stubFetch(answer);

    expect(await askForRegistration("iPhone")).toEqual(
      expect.stringMatching(`^${reason}$`),
    );
  });
});

describe("collectKey", () => {
  test("sends the secret in the body and takes the key", async () => {
    const bodies = stubFetch(Response.json({ key: "k" }));

    expect([await collectKey(REQUEST), bodies]).toEqual([
      { kind: "ok", key: "k" },
      [{ id: "r1", secret: "s1" }],
    ]);
  });

  test.each<[string, Response | "network", string]>([
    ["not allowed yet", Response.json({ key: null }), "waiting"],
    ["refused", Response.json({}, { status: 400 }), "ended"],
    ["not arriving", "network", "waiting"],
    ["broken", new Response("not json"), "waiting"],
  ])("goes on or ends when it is %s", async (_case, answer, kind) => {
    stubFetch(answer);

    expect(await collectKey(REQUEST)).toMatchObject({ kind });
  });
});
