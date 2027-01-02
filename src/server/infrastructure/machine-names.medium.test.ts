import { expect, test } from "bun:test";

import { readMachineNames } from "@/server/infrastructure/machine-names";

test("reads the names that the commands answer", () => {
  expect(
    readMachineNames({
      person: ["/bin/echo", "Alice Example"],
      computers: [["/bin/echo", "alices-mac"]],
    }),
  ).toEqual({ person: "Alice Example", computers: ["alices-mac"] });
});

test("gives an empty name for a command that fails or is missing", () => {
  expect(
    readMachineNames({
      person: ["/usr/bin/false"],
      computers: [["/nowhere/command"]],
    }),
  ).toEqual({ person: "", computers: [""] });
});

test("answers on any system without an error", () => {
  expect(readMachineNames()).toEqual({
    person: expect.any(String),
    computers: [expect.any(String), expect.any(String), expect.any(String)],
  });
});
