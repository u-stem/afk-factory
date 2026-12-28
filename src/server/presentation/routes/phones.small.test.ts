import { describe, expect, test } from "bun:test";

import { Hono } from "hono";

import type { PhoneUseCases } from "@/server/application/manage-phones";
import { phoneRoutes } from "@/server/presentation/routes/phones";

const JSON_BODY = {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: "{}",
};

function setUp(overrides: Partial<PhoneUseCases> = {}) {
  const calls: string[] = [];
  const phones: PhoneUseCases = {
    view: async () => ({
      phones: [],
      registration: null,
      tunnel: { kind: "missing" },
    }),
    start: async () => {
      calls.push("start");
      return true;
    },
    tunnelCommand: (kind) =>
      kind === "not_served" ? "sudo tailscale serve" : null,
    stop: () => {
      calls.push("stop");
    },
    allow: (id) => {
      calls.push(`allow ${id}`);
      return id === "r1";
    },
    refuse: (id) => {
      calls.push(`refuse ${id}`);
    },
    remove: (id) => {
      calls.push(`remove ${id}`);
      return id === "p1";
    },
    ...overrides,
  };
  const app = new Hono().route("/", phoneRoutes({ phones }));
  const send = async (path: string, init: RequestInit = {}) => {
    const response = await app.request(path, init);
    const text = await response.text();
    const body: unknown = text === "" ? null : JSON.parse(text);
    return { status: response.status, body };
  };
  return { send, calls };
}

describe("GET /phones", () => {
  test("shows the phones and the requests that wait", async () => {
    const { send } = setUp({
      view: async () => ({
        tunnel: { kind: "ready", host: "mac.ts.net", login: "o@example.com" },
        phones: [
          {
            id: "p1",
            name: "iPhone",
            registeredAt: new Date("2026-12-28T03:00:00.000Z"),
            lastUsedAt: new Date("2026-12-28T04:00:00.000Z"),
          },
          {
            id: "p2",
            name: "iPad",
            registeredAt: new Date("2026-12-28T02:00:00.000Z"),
            lastUsedAt: null,
          },
        ],
        registration: {
          remainingMs: 1000,
          requests: [{ id: "r1", number: "4821", name: "iPhone" }],
        },
      }),
    });

    expect(await send("/phones")).toEqual({
      status: 200,
      body: {
        phones: [
          {
            id: "p1",
            name: "iPhone",
            registeredAt: "2026-12-28T03:00:00.000Z",
            lastUsedAt: "2026-12-28T04:00:00.000Z",
          },
          {
            id: "p2",
            name: "iPad",
            registeredAt: "2026-12-28T02:00:00.000Z",
            lastUsedAt: null,
          },
        ],
        registration: {
          remainingMs: 1000,
          requests: [{ id: "r1", number: "4821", name: "iPhone" }],
        },
        tunnel: { kind: "ready", host: "mac.ts.net", command: null },
      },
    });
  });

  test("tells the command that is still to be run", async () => {
    const { send } = setUp({
      view: async () => ({
        phones: [],
        registration: null,
        tunnel: { kind: "not_served", host: "mac.ts.net", login: "o" },
      }),
    });

    expect((await send("/phones")).body).toMatchObject({
      tunnel: {
        kind: "not_served",
        host: "mac.ts.net",
        command: "sudo tailscale serve",
      },
    });
  });

  test("tells the new name when the phones know another one", async () => {
    const { send } = setUp({
      view: async () => ({
        phones: [],
        registration: null,
        tunnel: { kind: "moved", host: "mac.ts.net", login: "o" },
      }),
    });

    expect((await send("/phones")).body).toMatchObject({
      tunnel: { kind: "moved", host: "mac.ts.net", command: null },
    });
  });

  test("tells no name while there is none", async () => {
    expect((await setUp().send("/phones")).body).toMatchObject({
      tunnel: { kind: "missing", host: null, command: null },
    });
  });
});

describe("POST /phones/registration", () => {
  test("is refused while the phone could not connect", async () => {
    const { send } = setUp({ start: async () => false });

    expect(await send("/phones/registration", JSON_BODY)).toEqual({
      status: 409,
      body: { error: "not_ready" },
    });
  });
});

describe("the operations of the Mac", () => {
  const DELETE = { method: "DELETE" };

  test.each<[string, string, RequestInit, number, string]>([
    ["start", "/phones/registration", JSON_BODY, 204, "start"],
    ["stop", "/phones/registration", DELETE, 204, "stop"],
    [
      "allow",
      "/phones/registration/requests/r1/allow",
      JSON_BODY,
      204,
      "allow r1",
    ],
    [
      "allow what does not wait",
      "/phones/registration/requests/r9/allow",
      JSON_BODY,
      404,
      "allow r9",
    ],
    ["refuse", "/phones/registration/requests/r1", DELETE, 204, "refuse r1"],
    ["remove", "/phones/p1", DELETE, 204, "remove p1"],
    ["remove an unknown phone", "/phones/p9", DELETE, 404, "remove p9"],
  ])("%s", async (_case, path, init, status, call) => {
    const { send, calls } = setUp();
    const answer = await send(path, init);

    expect([answer.status, calls]).toEqual([status, [call]]);
  });
});
