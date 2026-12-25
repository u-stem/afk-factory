import { describe, expect, test } from "bun:test";

import { countReturnedFailures } from "@/server/infrastructure/counted-port";

type Port = {
  read(name: string): Promise<{ readonly ok: boolean; readonly name: string }>;
  skip(): Promise<string>;
  readonly label: string;
};

function setUp(ok: boolean) {
  const counted: string[] = [];
  const port: Port = {
    read: (name) => Promise.resolve({ ok, name }),
    skip: () => Promise.resolve("skipped"),
    label: "port",
  };
  const wrapped = countReturnedFailures(
    port,
    {
      read: (answer, [name]) =>
        answer.ok || name === "ignored" ? undefined : "gh_network",
    },
    (kind) => counted.push(kind),
  );
  return { wrapped, counted };
}

describe("countReturnedFailures", () => {
  test("counts a failure once, and returns the answer as it is", async () => {
    const { wrapped, counted } = setUp(false);

    expect([await wrapped.read("a"), counted]).toEqual([
      { ok: false, name: "a" },
      ["gh_network"],
    ]);
  });

  test.each([
    ["an answer that is not a failure", true, "a"],
    ["a failure that the arguments explain", false, "ignored"],
  ])("does not count %s", async (_case, ok, name) => {
    const { wrapped, counted } = setUp(ok);

    await wrapped.read(name);

    expect(counted).toEqual([]);
  });

  test("leaves the rest of the port as it is", async () => {
    const { wrapped, counted } = setUp(false);

    expect([
      await wrapped.skip(),
      wrapped.label,
      Reflect.get(wrapped, "toString") === Object.prototype.toString,
      counted,
    ]).toEqual(["skipped", "port", true, []]);
  });

  test("passes a thrown error on without counting it", async () => {
    const counted: string[] = [];
    const wrapped = countReturnedFailures(
      { read: () => Promise.reject<string>(new Error("boom")) },
      { read: () => "gh_network" },
      (kind) => counted.push(kind),
    );

    const failed = await wrapped.read().catch(String);

    expect([failed, counted]).toEqual(["Error: boom", []]);
  });
});
