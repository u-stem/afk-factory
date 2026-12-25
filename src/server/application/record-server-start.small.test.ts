import { expect, test } from "bun:test";

import type { ServerStartStore } from "@/server/application/ports/server-start-store";
import { createRecordServerStart } from "@/server/application/record-server-start";
import type { StopMark } from "@/server/domain/server-start";

const NOW = new Date("2026-12-25T09:00:00.000Z");
const MARK: StopMark = {
  pid: 7,
  by: "update",
  at: new Date("2026-12-25T08:00:00.000Z"),
  confirmed: true,
};

function setUp(add: ServerStartStore["add"]) {
  let marks: readonly StopMark[] = [MARK];
  const record = createRecordServerStart({
    starts: {
      latest: () => ({
        pid: 7,
        startedAt: new Date("2026-12-25T00:00:00.000Z"),
        end: null,
      }),
      add,
    },
    marks: {
      read: () => marks,
      clear: () => {
        marks = [];
      },
    },
    clock: { now: () => NOW },
    pid: 4242,
  });
  return { record, left: () => marks };
}

test("adds a start with the reason that the marks give, then removes them", () => {
  const added: unknown[] = [];
  const { record, left } = setUp((start) => {
    added.push([start, left()]);
    return 12;
  });

  expect([record(), added, left()]).toEqual([
    12,
    [[{ startedAt: NOW, pid: 4242, reason: "update" }, [MARK]]],
    [],
  ]);
});

test("keeps the marks for the next start when the start cannot be added", () => {
  const { record, left } = setUp(() => {
    throw new Error("disk full");
  });

  expect(record).toThrow("disk full");
  expect(left()).toEqual([MARK]);
});
