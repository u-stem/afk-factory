import { describe, expect, test } from "bun:test";

import { createManagePhones } from "@/server/application/manage-phones";

const PHONE = {
  id: "a",
  name: "iPhone",
  registeredAt: new Date(1),
  lastUsedAt: null,
};

function setUp() {
  const events: string[] = [];
  const manage = createManagePhones({
    phones: {
      list: () => [PHONE],
      remove: (id) => {
        events.push(`remove ${id}`);
        return id === "a";
      },
    },
    registration: { view: () => null },
    onRemoved: (id) => events.push(`cut ${id}`),
  });
  return { manage, events };
}

describe("manage phones", () => {
  test("shows the phones beside the registration", () => {
    expect(setUp().manage.view()).toEqual({
      phones: [PHONE],
      registration: null,
    });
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
