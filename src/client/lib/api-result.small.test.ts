import { describe, expect, test } from "bun:test";

import {
  type ActionResult,
  readFieldErrors,
  settle,
  toActionResult,
  toFieldErrors,
} from "@/client/lib/api-result";
import { noBody } from "@/shared/response-reading";

describe("toActionResult", () => {
  test.each<[string, { readonly status: number } | undefined, ActionResult]>([
    ["no response", undefined, { ok: false, reason: "network" }],
    ["204", { status: 204 }, { ok: true }],
    ["404", { status: 404 }, { ok: false, reason: "not_found" }],
    ["500", { status: 500 }, { ok: false, reason: "server" }],
    ["415", { status: 415 }, { ok: false, reason: "server" }],
  ])("turns the response into a result (%s)", (_case, response, expected) => {
    const result = toActionResult(response);

    expect(result).toEqual(expected);
  });
});

describe("readFieldErrors", () => {
  test("returns the errors in the body", async () => {
    const errors = [{ field: "name", code: "required" }];

    const result = await readFieldErrors({
      json: async () => ({ errors }),
    });

    expect(result).toEqual({ ok: false, reason: "invalid", errors });
  });

  test("treats a body that is not JSON as a server failure", async () => {
    const result = await readFieldErrors({
      json: () => Promise.reject(new SyntaxError("Unexpected token")),
    });

    expect(result).toEqual({ ok: false, reason: "server" });
  });

  test("treats a null body as a server failure", async () => {
    const result = await readFieldErrors({ json: async () => null });

    expect(result).toEqual({ ok: false, reason: "server" });
  });

  test("treats a body without errors as a server failure", async () => {
    const result = await readFieldErrors({ json: async () => ({}) });

    expect(result).toEqual({ ok: false, reason: "server" });
  });
});

describe("toFieldErrors", () => {
  test("returns the errors in the body", () => {
    const errors = [{ field: "name", code: "required" }];

    const result = toFieldErrors({ errors });

    expect(result).toEqual({ ok: false, reason: "invalid", errors });
  });

  test("treats a body that could not be read as a server failure", () => {
    const result = toFieldErrors(undefined);

    expect(result).toEqual({ ok: false, reason: "server" });
  });
});

describe("settle", () => {
  const rules = { 204: noBody({ ok: true } as const) };

  test("returns the value of the matching rule", async () => {
    const result = await settle(
      Promise.resolve({ status: 204, json: async () => ({}) }),
      rules,
    );

    expect(result).toEqual({ ok: true });
  });

  test("turns a request that did not reach the server into network", async () => {
    const result = await settle(
      Promise.reject<{ status: 204; json: () => Promise<unknown> }>(
        new TypeError("Failed to fetch"),
      ),
      rules,
    );

    expect(result).toEqual({ ok: false, reason: "network" });
  });

  test("turns a status that is not in the rules into server", async () => {
    const result = await settle(
      Promise.resolve({ status: 500, json: async () => ({}) }),
      rules,
    );

    expect(result).toEqual({ ok: false, reason: "server" });
  });
});
