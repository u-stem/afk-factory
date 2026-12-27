import { describe, expect, test } from "bun:test";

import { createManagePhones } from "@/server/application/manage-phones";

const PHONE = {
  id: "a",
  name: "iPhone",
  registeredAt: new Date(1),
  lastUsedAt: null,
};

function setUp({ opens = true }: { opens?: boolean } = {}) {
  const events: string[] = [];
  const manage = createManagePhones({
    phones: {
      list: () => [PHONE],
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
      open: async () => {
        events.push("open");
        return opens;
      },
    },
    tunnel: { read: async () => ({ kind: "missing" }) },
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
