import { describe, expect, test } from "bun:test";

import { resolveOpenAccess } from "@/server/infrastructure/open-access";

describe("resolveOpenAccess", () => {
  test.each([
    ["nothing set", {}],
    ["an empty value", { AFK_FACTORY_OPEN_ACCESS: "" }],
    ["another value", { AFK_FACTORY_OPEN_ACCESS: "true" }],
  ])("requires the key (%s)", (_case, env) => {
    expect(resolveOpenAccess(env, true)).toEqual({ ok: true, open: false });
  });

  test("turns the key off outside the production mode", () => {
    expect(resolveOpenAccess({ AFK_FACTORY_OPEN_ACCESS: "1" }, true)).toEqual({
      ok: true,
      open: true,
    });
  });

  test("requires the key in the production mode", () => {
    expect(resolveOpenAccess({}, false)).toEqual({ ok: true, open: false });
  });

  test("refuses to start in the production mode with the key turned off", () => {
    expect(resolveOpenAccess({ AFK_FACTORY_OPEN_ACCESS: "1" }, false)).toEqual({
      ok: false,
      message:
        "Refusing to start in production mode: AFK_FACTORY_OPEN_ACCESS=1 turns off the access key. Unset it. Only `bun preview` uses it.",
    });
  });
});
