import { describe, expect, test } from "bun:test";

import { createPhoneEntry } from "@/server/application/phone-entry";
import type {
  PhoneTunnelOwner,
  PhoneTunnelState,
} from "@/server/application/ports/phone-tunnel";

const OWNER = { host: "my-mac.example.ts.net", login: "owner@example.com" };
const PHONE = {
  id: "p1",
  name: "iPhone",
  registeredAt: new Date(1),
  lastUsedAt: null,
};
const READY = { kind: "ready", ...OWNER } as const;

function setUp({
  state = READY,
  owner = null,
  fails = false,
  phones = 1,
}: {
  state?: PhoneTunnelState;
  owner?: PhoneTunnelOwner | null;
  fails?: boolean;
  phones?: number;
} = {}) {
  let stored = owner;
  const events: string[] = [];
  const entry = createPhoneEntry({
    owners: {
      get: () => stored,
      set: (next) => {
        stored = next;
        events.push(`store ${next.host}`);
      },
    },
    phones: { list: () => Array.from({ length: phones }, () => PHONE) },
    tunnel: { read: async () => state },
    listen: async () => {
      events.push("listen");
      if (fails) throw new Error("path too long");
    },
    logError: () => events.push("log"),
  });
  return { entry, events };
}

describe("the owner of the entry", () => {
  test("is nobody before a registration", () => {
    expect(setUp().entry.owner()).toBeNull();
  });

  test("is the one that Tailscale named", async () => {
    const { entry } = setUp();
    await entry.open();

    expect(entry.owner()).toEqual(OWNER);
  });

  test("follows a new name of the Mac", async () => {
    const { entry } = setUp({
      owner: { ...OWNER, host: "old.example.ts.net" },
    });
    await entry.open();

    expect(entry.owner()?.host).toBe(OWNER.host);
  });
});

describe("open", () => {
  test("knows the owner before anything can arrive", async () => {
    const { entry, events } = setUp();
    await entry.open();

    expect(events).toEqual([`store ${OWNER.host}`, "listen"]);
  });

  test("listens only once", async () => {
    const { entry, events } = setUp();
    await entry.open();
    await entry.open();

    expect(events.filter((event) => event === "listen")).toHaveLength(1);
  });

  test("does not write the same owner again", async () => {
    const { entry, events } = setUp({ owner: OWNER });
    await entry.open();

    expect(events).toEqual(["listen"]);
  });

  test.each<PhoneTunnelState>([
    { kind: "missing" },
    { kind: "not_running" },
    { kind: "signed_out" },
    { kind: "no_owner" },
    { kind: "no_https" },
    { kind: "public" },
    { kind: "shared" },
    { kind: "not_served", ...OWNER },
  ])("stays closed while the tunnel is $kind", async (state) => {
    const { entry, events } = setUp({ state });

    expect([await entry.open(), events]).toEqual([false, []]);
  });

  test("answers that it could not listen, and tries again next time", async () => {
    const { entry, events } = setUp({ fails: true, owner: OWNER });
    const answers = [await entry.open(), await entry.open()];

    expect([answers, events]).toEqual([
      [false, false],
      ["listen", "log", "listen", "log"],
    ]);
  });
});

describe("resume", () => {
  test("listens again after a restart for a known owner", async () => {
    const { entry, events } = setUp({ owner: OWNER });
    await entry.resume();

    expect(events).toEqual(["listen"]);
  });

  test("opens nothing before a registration was started", async () => {
    const { entry, events } = setUp();
    await entry.resume();

    expect(events).toEqual([]);
  });

  test("opens nothing when no phone is left", async () => {
    const { entry, events } = setUp({ owner: OWNER, phones: 0 });
    await entry.resume();

    expect(events).toEqual([]);
  });
});
