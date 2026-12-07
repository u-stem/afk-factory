import { describe, expect, test } from "bun:test";

import { loopbackNoProxy } from "@/cli/proxy";

describe("loopbackNoProxy", () => {
  test("lists the loopback names when nothing is set", () => {
    expect(loopbackNoProxy({})).toEqual({
      NO_PROXY: "127.0.0.1,localhost",
      no_proxy: "127.0.0.1,localhost",
    });
  });

  test("treats an empty value as nothing", () => {
    expect(loopbackNoProxy({ NO_PROXY: "" }).NO_PROXY).toBe(
      "127.0.0.1,localhost",
    );
  });

  test("adds the loopback names after the hosts that are already listed", () => {
    expect(loopbackNoProxy({ NO_PROXY: "internal.example" }).NO_PROXY).toBe(
      "internal.example,127.0.0.1,localhost",
    );
  });

  test("keeps the two spellings apart", () => {
    expect(loopbackNoProxy({ no_proxy: "a.example" })).toEqual({
      NO_PROXY: "127.0.0.1,localhost",
      no_proxy: "a.example,127.0.0.1,localhost",
    });
  });
});
