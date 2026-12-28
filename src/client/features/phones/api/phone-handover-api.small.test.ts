import { afterEach, describe, expect, mock, spyOn, test } from "bun:test";

import { offerHandover } from "@/client/features/phones/api/phone-handover-api";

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

  test("does not fail when the Mac does not answer", async () => {
    stubFetch(() => {
      throw new TypeError("Failed to fetch");
    });

    expect(await offerHandover()).toBeUndefined();
  });
});
