import { describe, expect, test } from "bun:test";

import { createManagePhones } from "@/server/application/manage-phones";
import type {
  PhoneTunnelOwner,
  PhoneTunnelState,
} from "@/server/application/ports/phone-tunnel";

const PHONE = {
  id: "a",
  name: "iPhone",
  registeredAt: new Date(1),
  lastUsedAt: null,
};

const OWNER = { host: "my-mac.example.ts.net", login: "owner@example.com" };

function setUp({
  opens = true,
  tunnel = { kind: "missing" },
  owner = null,
  phones = [PHONE],
}: {
  opens?: boolean;
  tunnel?: PhoneTunnelState;
  owner?: PhoneTunnelOwner | null;
  phones?: readonly (typeof PHONE)[];
} = {}) {
  const events: string[] = [];
  const manage = createManagePhones({
    phones: {
      list: () => phones,
      remove: (id) => {
        events.push(`remove ${id}`);
        return id === "a";
      },
    },
    registration: {
      view: () => null,
      start: () => {
        events.push("start");
      },
    },
    entry: {
      owner: () => owner,
      open: async () => {
        events.push("open");
        return opens;
      },
    },
    tunnel: { read: async () => tunnel },
    onRemoved: (id) => events.push(`cut ${id}`),
  });
  return { manage, events };
}

describe("manage phones", () => {
  test("shows the phones beside the registration and the tunnel", async () => {
    expect(await setUp().manage.view()).toEqual({
      phones: [PHONE],
      registration: null,
      tunnel: { kind: "missing" },
    });
  });

  // 登録したデバイスは、前の名前とログイン名でしか通らない。つながっているとは伝えない。
  test.each([
    ["name", { ...OWNER, host: "old.example.ts.net" }],
    ["account", { ...OWNER, login: "other@example.com" }],
  ])("tells that the %s is not the one of the phones", async (_case, owner) => {
    const { manage } = setUp({ tunnel: { kind: "ready", ...OWNER }, owner });

    expect((await manage.view()).tunnel).toEqual({ kind: "moved", ...OWNER });
  });

  test.each([
    ["nothing changed", { owner: OWNER }],
    ["there is no phone that it would stop", { owner: null, phones: [] }],
    [
      "the phones that it stopped are gone",
      { owner: { ...OWNER, host: "old.example.ts.net" }, phones: [] },
    ],
  ])("is ready when %s", async (_case, given) => {
    const { manage } = setUp({ tunnel: { kind: "ready", ...OWNER }, ...given });

    expect((await manage.view()).tunnel.kind).toBe("ready");
  });

  test("opens the entry before it takes requests", async () => {
    const { manage, events } = setUp();

    expect([await manage.start(), events]).toEqual([true, ["open", "start"]]);
  });

  test("takes no request while the entry cannot be opened", async () => {
    const { manage, events } = setUp({ opens: false });

    expect([await manage.start(), events]).toEqual([false, ["open"]]);
  });

  test("cuts what runs only after the key stopped working", () => {
    const { manage, events } = setUp();
    manage.remove("a");

    expect(events).toEqual(["remove a", "cut a"]);
  });

  test("tells that there was no such phone", () => {
    const { manage, events } = setUp();

    expect([manage.remove("b"), events]).toEqual([false, ["remove b"]]);
  });
});
