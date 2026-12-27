import { describe, expect, test } from "bun:test";

import { tailscaleState } from "@/server/infrastructure/tailscale-state";

const SOCKET = "/data/phone/23500.sock";
const HOST = "my-mac.example.ts.net";
const OWNER = { host: HOST, login: "owner@example.com" };

// `tailscale status --json` のうち、使う所だけ。形は、Tailscale の ipn/ipnstate/ipnstate.go に合わせる。
const STATUS = {
  BackendState: "Running",
  CertDomains: [HOST],
  Self: { DNSName: `${HOST}.`, UserID: 42 },
  User: { "42": { ID: 42, LoginName: OWNER.login, DisplayName: "Owner" } },
};

// `tailscale serve status --json`。形は、ipn/serve.go の ServeConfig に合わせる。
const SERVED = {
  TCP: { "443": { HTTPS: true } },
  Web: { [`${HOST}:443`]: { Handlers: { "/": { Proxy: `unix:${SOCKET}` } } } },
};

const stateOf = (status: unknown, serve: unknown) =>
  tailscaleState(JSON.stringify(status), JSON.stringify(serve), SOCKET);

describe("tailscaleState", () => {
  test("is ready when only the owner's devices reach the socket", () => {
    expect(stateOf(STATUS, SERVED)).toEqual({ kind: "ready", ...OWNER });
  });

  test("tells the name of the Mac before anything is served", () => {
    expect(stateOf(STATUS, {})).toEqual({ kind: "not_served", ...OWNER });
  });

  test("does not take another service for this one", () => {
    const other = {
      ...SERVED,
      Web: {
        [`${HOST}:443`]: {
          Handlers: { "/": { Proxy: "http://127.0.0.1:3000" } },
        },
      },
    };

    expect(stateOf(STATUS, other).kind).toBe("not_served");
  });

  test("does not take a path under another service for this one", () => {
    const under = {
      Web: {
        [`${HOST}:443`]: {
          Handlers: { "/factory": { Proxy: `unix:${SOCKET}` } },
        },
      },
    };

    expect(stateOf(STATUS, under).kind).toBe("not_served");
  });

  test("is public as soon as Funnel is on, whatever else is right", () => {
    const funnel = { ...SERVED, AllowFunnel: { [`${HOST}:443`]: true } };

    expect(stateOf(STATUS, funnel)).toEqual({ kind: "public" });
  });

  test("is not public when Funnel was turned off again", () => {
    const off = { ...SERVED, AllowFunnel: { [`${HOST}:443`]: false } };

    expect(stateOf(STATUS, off).kind).toBe("ready");
  });

  test("sees Funnel of a command that still runs in a terminal", () => {
    const foreground = {
      ...SERVED,
      Foreground: { session: { AllowFunnel: { [`${HOST}:443`]: true } } },
    };

    expect(stateOf(STATUS, foreground)).toEqual({ kind: "public" });
  });

  test.each(["NeedsLogin", "Stopped", "NoState", "NeedsMachineAuth"])(
    "is signed out in the state %s",
    (BackendState) => {
      const status = { BackendState, CertDomains: null, Self: {}, User: null };

      expect(stateOf(status, {})).toEqual({ kind: "signed_out" });
    },
  );

  test("cannot be used without certificates", () => {
    expect(stateOf({ ...STATUS, CertDomains: null }, SERVED)).toEqual({
      kind: "no_https",
    });
  });

  test("has no owner on a tagged device", () => {
    const tagged = { ...STATUS, Self: { ...STATUS.Self, Tags: ["tag:ci"] } };

    expect(stateOf(tagged, SERVED)).toEqual({ kind: "no_owner" });
  });

  test("has no owner when the user is not told", () => {
    expect(stateOf({ ...STATUS, User: {} }, SERVED)).toEqual({
      kind: "no_owner",
    });
  });

  test.each([
    ["the status", "not json", "{}"],
    ["the services", JSON.stringify(STATUS), "not json"],
  ])("is signed out when %s cannot be read", (_case, status, serve) => {
    expect(tailscaleState(status, serve, SOCKET)).toEqual({
      kind: "signed_out",
    });
  });
});
