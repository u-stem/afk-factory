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

  // 同じ名前とポートに載るものは、ブラウザから見て同じオリジンなので、デバイスの鍵を読める。
  test.each([
    ["in the place of this one", { "/": { Proxy: "http://127.0.0.1:3000" } }],
    [
      "under this one",
      {
        "/": { Proxy: `unix:${SOCKET}` },
        "/other": { Proxy: "http://127.0.0.1:3000" },
      },
    ],
    [
      "that is only a text",
      { "/": { Proxy: `unix:${SOCKET}` }, "/hello": { Text: "hello" } },
    ],
    ["that has this one under it", { "/factory": { Proxy: `unix:${SOCKET}` } }],
  ])("is shared with another service %s", (_case, Handlers) => {
    const serve = { Web: { [`${HOST}:443`]: { Handlers } } };

    expect(stateOf(STATUS, serve)).toEqual({ kind: "shared" });
  });

  test("is shared with a command that still runs in a terminal", () => {
    const other = {
      Handlers: { "/other": { Proxy: "http://127.0.0.1:3000" } },
    };
    const serve = {
      ...SERVED,
      Foreground: { session: { Web: { [`${HOST}:443`]: other } } },
    };

    expect(stateOf(STATUS, serve)).toEqual({ kind: "shared" });
  });

  test("is not shared with a service on another port", () => {
    const other = { Handlers: { "/": { Proxy: "http://127.0.0.1:3000" } } };
    const serve = { Web: { ...SERVED.Web, [`${HOST}:8443`]: other } };

    expect(stateOf(STATUS, serve).kind).toBe("ready");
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

  // サービスが動いていないと、`tailscale` は標準出力に何も書かない。
  test.each([
    ["the status", "", "{}"],
    ["the services", JSON.stringify(STATUS), ""],
  ])("is not running when %s cannot be read", (_case, status, serve) => {
    expect(tailscaleState(status, serve, SOCKET)).toEqual({
      kind: "not_running",
    });
  });

  test("is signed out even when the services cannot be read yet", () => {
    const status = JSON.stringify({ BackendState: "NeedsLogin" });

    expect(tailscaleState(status, "", SOCKET)).toEqual({ kind: "signed_out" });
  });
});
