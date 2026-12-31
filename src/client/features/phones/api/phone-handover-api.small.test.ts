import { afterEach, describe, expect, mock, spyOn, test } from "bun:test";

import { offerHandover } from "@/client/features/phones/api/phone-handover-api";
import { apiChanges } from "@/client/lib/api-fetch";

afterEach(() => {
  mock.restore();
});

function stubFetch(answer: () => Response) {
  const sent: unknown[] = [];
  const stub = Object.assign(
    async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
      sent.push([
        init?.method,
        input instanceof Request ? input.url : input.toString(),
      ]);
      return answer();
    },
    { preconnect: globalThis.fetch.preconnect },
  );
  spyOn(globalThis, "fetch").mockImplementation(stub);
  return sent;
}

describe("offerHandover", () => {
  test("asks the Mac for the cookie", async () => {
    const sent = stubFetch(() => new Response(null, { status: 204 }));
    await offerHandover();

    expect(sent).toEqual([["PUT", "/api/phone/handover"]]);
  });

  test("does not count as a change, so that the kept screens stay", async () => {
    stubFetch(() => new Response(null, { status: 204 }));
    const before = apiChanges();
    await offerHandover();

    expect(apiChanges()).toBe(before);
  });

  test("does not fail when the Mac does not answer", async () => {
    stubFetch(() => {
      throw new TypeError("Failed to fetch");
    });

    expect(await offerHandover()).toBeUndefined();
  });
});
