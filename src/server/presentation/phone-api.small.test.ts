import { describe, expect, test } from "bun:test";

import type { ApiUseCases } from "@/server/presentation/api-use-cases";
import { createPhoneApi } from "@/server/presentation/phone-api";

const HOST = "mac.example.ts.net";
const LOGIN = "owner@example.com";
const KEY = "phone-key";
const NO_ITEMS = { items: [], doneCount: 0, doneCountByProduct: new Map() };
const QUESTION = {
  conversation: "0192ce07-8c4f-4d66-afec-2482b5c9b03c",
  question: "What now?",
  view: { path: "/" },
  turns: [],
};
const ID = "0192ce07-8c4f-7d66-afec-2482b5c9b03c";

// 使われたユースケースの名前を記録する。答えは、テストごとに `answers` で渡す。
function recordingUseCases(
  used: string[],
  answers: Partial<ApiUseCases>,
): ApiUseCases {
  // oxlint-disable-next-line typescript/consistent-type-assertions -- 百を超えるユースケースのうち、届いたものの名前だけを見るため
  return new Proxy(answers, {
    get(target, name) {
      used.push(String(name));
      return Reflect.get(target, name);
    },
  }) as ApiUseCases;
}

function setUp(
  answers: Partial<ApiUseCases> = {},
  routes?: ReadonlySet<string>,
) {
  let registered = true;
  const used: string[] = [];
  const removed: string[] = [];
  const followed: string[] = [];
  const subscribed: unknown[] = [];
  const unsubscribed: string[] = [];
  const api = createPhoneApi(recordingUseCases(used, answers), {
    entry: () => ({ host: HOST, login: LOGIN }),
    access: (key) => (registered && key === KEY ? "phone-1" : null),
    registration: {
      ask: (name) =>
        name === "late"
          ? { kind: "closed" }
          : { kind: "waiting", id: "r1", secret: "s1", number: "4821" },
      collect: (id, secret) => {
        if (secret !== "s1") return { kind: "invalid" };
        return id === "r1" ? { kind: "ok", key: KEY } : { kind: "waiting" };
      },
    },
    ...(routes !== undefined && { routes }),
    remove: (id) => removed.push(id),
    push: {
      publicKey: () => "server-key",
      subscribe: async (id, target, { trial }) => {
        subscribed.push([id, target, trial]);
        return !trial;
      },
      unsubscribe: (id) => unsubscribed.push(id),
    },
    streams: {
      follow: (id, response) => {
        followed.push(id);
        return response;
      },
    },
    logError: () => undefined,
  });
  used.length = 0;
  const send = async (
    method: string,
    path: string,
    options: {
      key?: string | null;
      body?: unknown;
      login?: string;
      cookie?: string;
    } = {},
  ) => {
    const { key = KEY, body, login = LOGIN, cookie } = options;
    const response = await api.request(`/api${path}`, {
      method,
      headers: {
        Host: "localhost",
        "X-Forwarded-Host": HOST,
        "Tailscale-User-Login": login,
        Origin: `https://${HOST}`,
        ...(key !== null && { Authorization: `Bearer ${key}` }),
        ...(cookie !== undefined && { Cookie: cookie }),
        ...(body !== undefined && { "Content-Type": "application/json" }),
      },
      ...(body !== undefined && { body: JSON.stringify(body) }),
    });
    const text = await response.text();
    const json: unknown = text === "" ? null : JSON.parse(text);
    return { status: response.status, body: json, headers: response.headers };
  };
  const unregister = () => {
    registered = false;
  };
  return {
    api,
    send,
    used,
    removed,
    followed,
    subscribed,
    unsubscribed,
    unregister,
  };
}

describe("a phone that is not registered", () => {
  test("cannot read anything", async () => {
    const { send, used } = setUp();
    const { status } = await send("GET", "/work-items", { key: null });

    expect([status, used]).toEqual([401, []]);
  });

  test("cannot use another key", async () => {
    const { status } = await setUp().send("GET", "/work-items", { key: "x" });

    expect(status).toBe(401);
  });

  test("does not learn which operations exist", async () => {
    const { status } = await setUp().send("GET", "/nope", { key: null });

    expect(status).toBe(401);
  });

  test("gets a number to show when it asks, and no cache keeps the secret", async () => {
    const { status, body, headers } = await setUp().send(
      "POST",
      "/phone/requests",
      { key: null, body: { name: "iPhone" } },
    );

    expect([status, body, headers.get("Cache-Control")]).toEqual([
      201,
      { id: "r1", secret: "s1", number: "4821" },
      "no-store",
    ]);
  });

  test.each([
    ["/phone/requests", { name: "x".repeat(129) }],
    ["/phone/key", { id: "x".repeat(129), secret: "s1" }],
    ["/phone/key", { id: "r1", secret: "x".repeat(129) }],
  ])("cannot send long values to %s", async (path, body) => {
    const { status } = await setUp().send("POST", path, { key: null, body });

    expect(status).toBe(400);
  });

  test("is told that the registration is closed", async () => {
    const { status, body } = await setUp().send("POST", "/phone/requests", {
      key: null,
      body: { name: "late" },
    });

    expect([status, body]).toEqual([409, { error: "closed" }]);
  });

  test("cannot even ask as another user of the tailnet", async () => {
    const { status } = await setUp().send("POST", "/phone/requests", {
      key: null,
      login: "guest@example.com",
      body: { name: "iPhone" },
    });

    expect(status).toBe(403);
  });

  test("gets its key once the Mac allowed it, and no cache keeps it", async () => {
    const { status, body, headers } = await setUp().send("POST", "/phone/key", {
      key: null,
      body: { id: "r1", secret: "s1" },
    });

    expect([status, body, headers.get("Cache-Control")]).toEqual([
      200,
      { key: KEY },
      "no-store",
    ]);
  });

  test("goes on waiting without a key", async () => {
    const { status, body } = await setUp().send("POST", "/phone/key", {
      key: null,
      body: { id: "r2", secret: "s1" },
    });

    expect([status, body]).toEqual([200, { key: null }]);
  });

  test("gets no key for another's request", async () => {
    const { status } = await setUp().send("POST", "/phone/key", {
      key: null,
      body: { id: "r1", secret: "guess" },
    });

    expect(status).toBe(400);
  });

  test("gets an answer to a broken body", async () => {
    const { status } = await setUp().send("POST", "/phone/key", {
      key: null,
      body: "not an object",
    });

    expect(status).toBe(400);
  });
});

// ホーム画面に足したアプリは、Safari の cookie だけを写して始まる。
describe("handing the registration over to the app on the home screen", () => {
  const HANDED = `__Secure-phone-handover=${KEY}`;

  test("a registered phone leaves its key in a cookie that only the way of taking it over gets", async () => {
    const { status, headers } = await setUp().send("PUT", "/phone/handover", {
      body: {},
    });

    expect([status, headers.get("Set-Cookie")]).toEqual([
      204,
      `${HANDED}; Max-Age=86400; Path=/api/phone/handover; HttpOnly; Secure; SameSite=Strict`,
    ]);
  });

  test("a phone without a registration leaves nothing", async () => {
    const { status, headers } = await setUp().send("PUT", "/phone/handover", {
      key: null,
      body: {},
      cookie: HANDED,
    });

    expect([status, headers.get("Set-Cookie")]).toEqual([401, null]);
  });

  test("the app takes the key over, and no cache keeps it", async () => {
    const { status, body, headers } = await setUp().send(
      "POST",
      "/phone/handover",
      { key: null, body: {}, cookie: HANDED },
    );

    expect([status, body, headers.get("Cache-Control")]).toEqual([
      200,
      { key: KEY },
      "no-store",
    ]);
  });

  test("the cookie is gone once it was used", async () => {
    const { headers } = await setUp().send("POST", "/phone/handover", {
      key: null,
      body: {},
      cookie: HANDED,
    });

    expect(headers.get("Set-Cookie")).toBe(
      "__Secure-phone-handover=; Max-Age=0; Path=/api/phone/handover; Secure",
    );
  });

  test.each([
    ["no cookie", undefined],
    ["the key of a removed phone", "__Secure-phone-handover=old"],
  ])("there is nothing to take over with %s", async (_case, cookie) => {
    const { status, body } = await setUp().send("POST", "/phone/handover", {
      key: null,
      body: {},
      ...(cookie !== undefined && { cookie }),
    });

    expect([status, body]).toEqual([200, { key: null }]);
  });

  test("the cookie opens nothing else", async () => {
    const { status } = await setUp().send("GET", "/work-items", {
      key: null,
      cookie: HANDED,
    });

    expect(status).toBe(401);
  });

  test("another user of the tailnet cannot take it over", async () => {
    const { status } = await setUp().send("POST", "/phone/handover", {
      key: null,
      body: {},
      login: "guest@example.com",
      cookie: HANDED,
    });

    expect(status).toBe(403);
  });
});

describe("a registered phone", () => {
  test("reads the work items", async () => {
    const { send } = setUp({ listWorkItems: () => NO_ITEMS });
    const { status, body } = await send("GET", "/work-items");

    expect([status, body]).toMatchObject([200, { items: [] }]);
  });

  // Mac の鍵を受け取れると、デバイスの範囲を抜けられる。
  test.each<[string, string, unknown]>([
    ["POST", "/sign-in/codes", {}],
    ["POST", "/sign-in/open", {}],
    ["POST", "/sign-in/key", { code: "x" }],
    ["POST", "/factory/update", {}],
    ["PUT", "/factory/hold", { seconds: 60 }],
    ["GET", "/data-location", undefined],
    ["POST", "/products", { name: "x" }],
    ["PUT", `/products/${ID}/scheduled-checks`, {}],
    ["POST", `/work-items/${ID}/runs/${ID}/push-approval`, {}],
    ["GET", "/phones", undefined],
    ["POST", "/phones/registration", {}],
    ["POST", `/phones/registration/requests/${ID}/allow`, {}],
    ["DELETE", `/phones/${ID}`, undefined],
    ["PUT", `/products/${ID}/run-limits`, {}],
    ["POST", `/products/${ID}/repositories`, {}],
  ])("cannot reach %s %s", async (method, path, body) => {
    const { send, used } = setUp();
    const answer = await send(method, path, { body });

    expect([answer.status, used]).toEqual([404, []]);
  });

  test("is told in JSON that an operation does not exist", async () => {
    const { status, body } = await setUp().send("GET", "/nope");

    expect([status, body]).toEqual([404, { error: "Not Found" }]);
  });

  // `/work-items/done` は、`/work-items/:id` の形にも合う。出すと決めたものの形に、ほかの操作が紛れて通らないこと。
  test("cannot reach a kept operation through the shape of a given one", async () => {
    const { send, used } = setUp({}, new Set(["GET /work-items/:id"]));
    const { status } = await send("GET", "/work-items/done");

    expect([status, used]).toEqual([404, []]);
  });

  test("turns the auto-run on", async () => {
    const calls: unknown[] = [];
    const { send } = setUp({
      updateFactorySettings: (changes) => {
        calls.push(changes);
        return { ok: false, errors: [] };
      },
    });
    await send("PATCH", "/factory/settings", { body: { autoRun: true } });

    expect(calls).toEqual([{ autoRun: true }]);
  });

  test.each([
    ["a limit", { budgetUsd: 1000 }],
    ["a limit beside the auto-run", { autoRun: true, budgetUsd: 1000 }],
    ["nothing", {}],
  ])("cannot change %s in the settings", async (_case, body) => {
    const { send, used } = setUp();
    const { status } = await send("PATCH", "/factory/settings", { body });

    expect([status, used]).toEqual([400, []]);
  });

  test("marks what it adds, whatever the body says about itself", async () => {
    const sources: unknown[] = [];
    const { send } = setUp({
      addWorkItem: (_input, { source }) => {
        sources.push(source);
        return { ok: true, value: { id: ID } };
      },
    });
    await send("POST", "/work-items", {
      body: { title: "x", kind: "feature", source: "cli" },
    });

    expect(sources).toEqual(["phone"]);
  });

  const NOTE = { digest: "d".repeat(64), note: "Smaller" };

  test.each([
    ["requirements-redo", NOTE],
    ["design-redo", NOTE],
    ["mockup-redo", { ...NOTE, places: [] }],
  ])("marks what it sends back with %s", async (path, body) => {
    const entries: string[] = [];
    const { api } = setUp({
      redoGateDocument: async (_document, _id, _runId, input) => {
        entries.push(input.entry);
        return { ok: true };
      },
      redoMockup: async (_id, _runId, input) => {
        entries.push(input.entry);
        return { ok: true };
      },
    });

    await api.request(`/api/work-items/${ID}/runs/${ID}/${path}`, {
      method: "POST",
      headers: {
        Host: "localhost",
        "X-Forwarded-Host": HOST,
        "Tailscale-User-Login": LOGIN,
        Origin: `https://${HOST}`,
        Authorization: `Bearer ${KEY}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(body),
    });

    expect(entries).toEqual(["phone"]);
  });

  test("marks what it approves", async () => {
    const entries: string[] = [];
    const { api } = setUp({
      approveGateDocument: async (_document, _id, _runId, input) => {
        entries.push(input.entry);
        return { ok: true };
      },
    });

    await api.request(`/api/work-items/${ID}/runs/${ID}/design-approval`, {
      method: "POST",
      headers: {
        Host: "localhost",
        "X-Forwarded-Host": HOST,
        "Tailscale-User-Login": LOGIN,
        Origin: `https://${HOST}`,
        Authorization: `Bearer ${KEY}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ digest: "d".repeat(64) }),
    });

    expect(entries).toEqual(["phone"]);
  });

  test.each([
    ["confirm", { runId: ID }],
    ["continue", { inputRequestId: ID, note: "" }],
    ["complete-no-change", { inputRequestId: ID, closeIssue: false }],
  ])("marks what it decides with %s", async (path, body) => {
    const entries: string[] = [];
    const { send } = setUp({
      confirmWorkItem: (_id, input) => {
        entries.push(input.entry);
        return { ok: true };
      },
      continueWorkItem: async (_id, input) => {
        entries.push(input.entry);
        return { ok: true };
      },
      completeNoChange: async (_id, input) => {
        entries.push(input.entry);
        return { ok: true };
      },
    });

    await send("POST", `/work-items/${ID}/${path}`, { body });

    expect(entries).toEqual(["phone"]);
  });

  test.each([
    ["close-and-retry", { reason: "approach", prNumber: 7 }],
    ["close-and-cancel", { reason: "approach", prNumber: 7 }],
    ["review-post", { runId: ID }],
    ["leftover-issue", { action: "keep" }],
  ])("marks what it writes to GitHub with %s", async (path, body) => {
    const entries: string[] = [];
    const record = (input: { readonly entry: string }) => {
      entries.push(input.entry);
      return { ok: true } as const;
    };
    const { send } = setUp({
      closeAndRetryWorkItem: async (_id, input) => record(input),
      closeAndCancelWorkItem: async (_id, input) => record(input),
      requestReviewPost: async (_id, input) => record(input),
      decideLeftoverIssue: (_id, input) => record(input),
    });

    await send("POST", `/work-items/${ID}/${path}`, { body });

    expect(entries).toEqual(["phone"]);
  });

  test("marks what it adds with images", async () => {
    const sources: unknown[] = [];
    const { api } = setUp({
      addWorkItemWithImages: (_input, _images, { source }) => {
        sources.push(source);
        return { ok: true, value: { id: ID } };
      },
    });
    const body = new FormData();
    body.append("item", JSON.stringify({ title: "x", kind: "feature" }));
    body.append("image", new File([new Uint8Array([1])], "a.png"));
    await api.request("/api/work-items/with-images", {
      method: "POST",
      headers: {
        "X-Forwarded-Host": HOST,
        "Tailscale-User-Login": LOGIN,
        Origin: `https://${HOST}`,
        Authorization: `Bearer ${KEY}`,
      },
      body,
    });

    expect(sources).toEqual(["phone"]);
  });

  test("removes itself", async () => {
    const { send, removed } = setUp();
    const { status } = await send("DELETE", "/phone");

    expect([status, removed]).toEqual([204, ["phone-1"]]);
  });

  test("gets no answer when it was removed while the server worked on it", async () => {
    let stopped: AbortSignal | undefined;
    const { send, followed, unregister } = setUp({
      answerQuestion: async (_question, emit, signal) => {
        stopped = signal;
        unregister();
        emit({ type: "text", text: "secret" });
        return {
          ok: true,
          done: new Promise((resolve) => {
            signal.addEventListener("abort", () => resolve());
          }),
        };
      },
    });
    const { status, body } = await send("POST", "/assistant/questions", {
      body: QUESTION,
    });

    expect([status, body, followed, stopped?.aborted]).toEqual([
      401,
      { error: "Unauthorized" },
      [],
      true,
    ]);
  });

  test("has its answers followed, so that a removal can cut them", async () => {
    const { send, followed } = setUp({ listWorkItems: () => NO_ITEMS });
    await send("GET", "/work-items");

    expect(followed).toEqual(["phone-1"]);
  });
});

describe("the notifications of a phone", () => {
  const TARGET = {
    endpoint: "https://web.push.apple.com/device-1",
    p256dh: "p".repeat(87),
    auth: "a".repeat(22),
  };

  test("need the key of this Mac to be turned on", async () => {
    const { send } = setUp();
    const { status, body } = await send("GET", "/phone/notifications");

    expect([status, body]).toEqual([200, { publicKey: "server-key" }]);
  });

  test("are turned on for the phone that asks", async () => {
    const { send, subscribed } = setUp();
    const { status, body } = await send("PUT", "/phone/notifications", {
      body: { ...TARGET, trial: false },
    });

    expect([status, body, subscribed]).toEqual([
      200,
      { delivered: true },
      [["phone-1", TARGET, false]],
    ]);
  });

  test("tell when the trial was not taken", async () => {
    const { send } = setUp();
    const { body } = await send("PUT", "/phone/notifications", {
      body: { ...TARGET, trial: true },
    });

    expect(body).toEqual({ delivered: false });
  });

  test("are turned off for the phone that asks", async () => {
    const { send, unsubscribed } = setUp();
    const { status } = await send("DELETE", "/phone/notifications");

    expect([status, unsubscribed]).toEqual([204, ["phone-1"]]);
  });

  test.each([
    ["an address outside Apple", { endpoint: "https://example.com/push" }],
    ["an address on this Mac", { endpoint: "http://127.0.0.1:23500/api" }],
    ["a public key of another length", { p256dh: "p".repeat(86) }],
    ["a public key with other letters", { p256dh: "+".repeat(87) }],
    ["a shared value of another length", { auth: "a".repeat(23) }],
    ["a phone of its own choice", { phoneId: "phone-2" }],
  ])("are not turned on for %s", async (_name, change) => {
    const { send, subscribed } = setUp();
    const { status } = await send("PUT", "/phone/notifications", {
      body: { ...TARGET, trial: false, ...change },
    });

    expect([status, subscribed]).toEqual([400, []]);
  });

  test.each(["GET", "PUT", "DELETE"])(
    "cannot be touched without a key (%s)",
    async (method) => {
      const { send, subscribed, unsubscribed } = setUp();
      const { status } = await send(method, "/phone/notifications", {
        key: null,
        ...(method === "PUT" && { body: { ...TARGET, trial: false } }),
      });

      expect([status, subscribed, unsubscribed]).toEqual([401, [], []]);
    },
  );
});
