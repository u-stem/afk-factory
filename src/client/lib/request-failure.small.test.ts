import { describe, expect, test } from "bun:test";

import {
  isRequestFailure,
  RequestFailure,
  sendRequest,
} from "@/client/lib/request-failure";

describe("sendRequest", () => {
  test("returns the response", async () => {
    const response = { status: 200 };

    expect(await sendRequest(async () => response)).toBe(response);
  });

  test("turns a network error into a request failure", async () => {
    const send = sendRequest(async () => {
      throw new TypeError("Failed to fetch");
    });

    expect(await send.catch((error: unknown) => error)).toBeInstanceOf(
      RequestFailure,
    );
  });

  test("keeps the network error as the cause", async () => {
    const network = new TypeError("Failed to fetch");
    const error = await sendRequest(async () => {
      throw network;
    }).catch((caught: unknown) => caught);

    expect(error instanceof Error && error.cause).toBe(network);
  });
});

describe("isRequestFailure", () => {
  test("is true for a request failure", () => {
    expect(isRequestFailure(new RequestFailure("Failed to load: 500"))).toBe(
      true,
    );
  });

  test.each([
    ["a parse error", new SyntaxError("Unexpected token")],
    ["a plain error", new Error("boom")],
    ["a thrown string", "boom"],
  ])("is false for %s", (_case, error) => {
    expect(isRequestFailure(error)).toBe(false);
  });
});
