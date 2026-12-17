import { describe, expect, test } from "bun:test";

import {
  noBody,
  readResponse,
  tolerant,
  unexpectedStatus,
} from "@/shared/response-reading";

// 状態と、本文を読む関数を持つ偽の応答。
function respond(status: number, json: () => Promise<unknown>) {
  return { status, json };
}

const unreadable = () => Promise.reject(new SyntaxError("Unexpected token"));

describe("readResponse", () => {
  test("returns the value of a rule that does not read the body", async () => {
    const outcome = await readResponse(respond(204, unreadable), {
      204: noBody("done"),
    });

    expect(outcome).toEqual({ kind: "matched", value: "done" });
  });

  test("passes the JSON body to a function rule", async () => {
    const outcome = await readResponse(
      respond(200, async () => ({ id: "a" })),
      { 200: (body: unknown) => ({ body }) },
    );

    expect(outcome).toEqual({ kind: "matched", value: { body: { id: "a" } } });
  });

  test("reports a function rule's body that is not JSON as unexpected", async () => {
    const outcome = await readResponse(respond(409, unreadable), {
      409: (body: unknown) => body,
    });

    expect(outcome).toEqual({ kind: "unexpected", status: 409 });
  });

  test("passes the JSON body to a tolerant rule", async () => {
    const outcome = await readResponse(
      respond(409, async () => ({ reason: "stale" })),
      { 409: tolerant((body: unknown) => ({ body })) },
    );

    expect(outcome).toEqual({
      kind: "matched",
      value: { body: { reason: "stale" } },
    });
  });

  test("passes undefined to a tolerant rule when the body is not JSON", async () => {
    const outcome = await readResponse(respond(409, unreadable), {
      409: tolerant((body: unknown) => ({ body })),
    });

    expect(outcome).toEqual({ kind: "matched", value: { body: undefined } });
  });

  test("passes a JSON null to a tolerant rule as null", async () => {
    const outcome = await readResponse(
      respond(409, async () => null),
      { 409: tolerant((body: unknown) => ({ body })) },
    );

    expect(outcome).toEqual({ kind: "matched", value: { body: null } });
  });

  test("reports a status the operation does not expect as unexpected", async () => {
    const outcome = await readResponse(respond(400, unreadable), {
      400: unexpectedStatus,
    });

    expect(outcome).toEqual({ kind: "unexpected", status: 400 });
  });

  test("rejects, at type level, rules that miss a status the response type can have", async () => {
    type TypedResponse =
      | { readonly status: 204; readonly json: () => Promise<never> }
      | { readonly status: 404; readonly json: () => Promise<never> };
    // 代入すると、型が 204 の側に絞り込まれるので、関数の戻り値で受ける。
    const respondTyped = (): TypedResponse => ({
      status: 204,
      json: () => Promise.reject(new Error("not read")),
    });

    // @ts-expect-error 404 が表にない。
    const outcome = await readResponse(respondTyped(), {
      204: noBody("done"),
    });

    expect(outcome).toEqual({ kind: "matched", value: "done" });
  });

  test("rejects, at type level, rules that list a status the response type cannot have", async () => {
    type TypedResponse = {
      readonly status: 204;
      readonly json: () => Promise<never>;
    };
    const respondTyped = (): TypedResponse => ({
      status: 204,
      json: () => Promise.reject(new Error("not read")),
    });

    const outcome = await readResponse(respondTyped(), {
      204: noBody("done"),
      // @ts-expect-error 404 は、ルートの型が返さない。
      404: noBody("gone"),
    });

    expect(outcome).toEqual({ kind: "matched", value: "done" });
  });

  test("rejects the returned promise when a rule throws", async () => {
    const promise = readResponse(
      respond(409, async () => ({})),
      {
        409: () => {
          throw new Error("rule failed");
        },
      },
    );

    const rejection = await promise.catch((error: unknown) => error);

    expect(rejection).toEqual(new Error("rule failed"));
  });

  test("reports a status that is not in the rules as unexpected", async () => {
    const outcome = await readResponse(respond(500, unreadable), {
      204: noBody("done"),
    });

    expect(outcome).toEqual({ kind: "unexpected", status: 500 });
  });
});
