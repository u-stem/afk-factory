import { describe, expect, test } from "bun:test";

import { resolveOpenAccess } from "@/server/infrastructure/open-access";

describe("resolveOpenAccess", () => {
  test.each([
    ["nothing set", {}],
    ["an empty value", { AFKTORY_OPEN_ACCESS: "" }],
    ["another value", { AFKTORY_OPEN_ACCESS: "true" }],
  ])("requires the key (%s)", (_case, env) => {
    expect(resolveOpenAccess(env, true)).toEqual({ ok: true, open: false });
  });

  test("turns the key off for a preview, which fixes the version", () => {
    const env = {
      AFKTORY_OPEN_ACCESS: "1",
      AFKTORY_VERSION_OVERRIDE: "@",
    };

    expect(resolveOpenAccess(env, true)).toEqual({ ok: true, open: true });
  });

  // 見本でないサーバー(`bun dev` など)に指定が残っていても、鍵を外さない。
  test.each([
    ["no fixed version", { AFKTORY_OPEN_ACCESS: "1" }],
    [
      "an empty fixed version",
      { AFKTORY_OPEN_ACCESS: "1", AFKTORY_VERSION_OVERRIDE: "" },
    ],
  ])("refuses to turn the key off outside a preview (%s)", (_case, env) => {
    expect(resolveOpenAccess(env, true)).toEqual({
      ok: false,
      message:
        "Refusing to start: AFKTORY_OPEN_ACCESS=1 turns off the access key, and only `bun preview` may set it. Unset it.",
    });
  });

  test("requires the key in the production mode", () => {
    expect(resolveOpenAccess({}, false)).toEqual({ ok: true, open: false });
  });

  test("refuses to start in the production mode with the key turned off", () => {
    const env = {
      AFKTORY_OPEN_ACCESS: "1",
      AFKTORY_VERSION_OVERRIDE: "@",
    };

    expect(resolveOpenAccess(env, false)).toEqual({
      ok: false,
      message:
        "Refusing to start in production mode: AFKTORY_OPEN_ACCESS=1 turns off the access key. Unset it. Only `bun preview` uses it.",
    });
  });
});
