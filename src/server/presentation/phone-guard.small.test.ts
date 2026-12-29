import { describe, expect, test } from "bun:test";

import { Hono } from "hono";

import { phoneGuard } from "@/server/presentation/phone-guard";

const HOST = "mac.example.ts.net";
const LOGIN = "owner@example.com";

// Tailscale Serve が、持ち主のデバイスの画面からの要求に付けるもの。
const FROM_PHONE = {
  Host: "localhost",
  "X-Forwarded-Host": HOST,
  "Tailscale-User-Login": LOGIN,
};

const FROM_SCREEN = { ...FROM_PHONE, Origin: `https://${HOST}` };

async function statusOf(
  headers: Record<string, string>,
  init: RequestInit = {},
  entry: { host: string; login: string } | null = { host: HOST, login: LOGIN },
): Promise<number> {
  const app = new Hono()
    .use(phoneGuard(() => entry))
    .all("*", (c) => c.text("passed"));
  const response = await app.request("/api/work-items", { ...init, headers });
  return response.status;
}

const JSON_POST = { method: "POST", body: "{}" };

describe("phoneGuard", () => {
  test("passes a read from the owner's phone", async () => {
    expect(await statusOf(FROM_PHONE)).toBe(200);
  });

  test("passes a write from the screen on the owner's phone", async () => {
    const headers = { ...FROM_SCREEN, "Content-Type": "application/json" };

    expect(await statusOf(headers, JSON_POST)).toBe(200);
  });

  test("refuses everything while no phone entry is set up", async () => {
    expect(await statusOf(FROM_PHONE, {}, null)).toBe(403);
  });

  test.each<[string, Record<string, string>]>([
    // Funnel(公開)とタグの付いた端末は、利用者の名前を持たない。
    [
      "nobody's name, as through Funnel",
      { Host: "localhost", "X-Forwarded-Host": HOST },
    ],
    ["the mark of Funnel", { ...FROM_PHONE, "Tailscale-Funnel-Request": "?1" }],
    [
      "another user of the tailnet",
      { ...FROM_PHONE, "Tailscale-User-Login": "guest@example.com" },
    ],
    [
      "a name that only starts with the owner's",
      { ...FROM_PHONE, "Tailscale-User-Login": `${LOGIN}.evil.test` },
    ],
    ["no forwarded host", { Host: "localhost", "Tailscale-User-Login": LOGIN }],
    ["another host", { ...FROM_PHONE, "X-Forwarded-Host": "evil.test" }],
    [
      "the name as the host but not as the forwarded host",
      { Host: HOST, "Tailscale-User-Login": LOGIN },
    ],
    ["another origin", { ...FROM_PHONE, Origin: "https://evil.test" }],
    ["the origin without TLS", { ...FROM_PHONE, Origin: `http://${HOST}` }],
    [
      "another port of the same name",
      { ...FROM_PHONE, Origin: `https://${HOST}:8443` },
    ],
    ["an opaque origin", { ...FROM_PHONE, Origin: "null" }],
    [
      "a page of another site",
      { ...FROM_PHONE, "Sec-Fetch-Site": "cross-site" },
    ],
    [
      "another name of the same tailnet",
      { ...FROM_PHONE, "Sec-Fetch-Site": "same-site" },
    ],
  ])("refuses %s", async (_case, headers) => {
    expect(await statusOf(headers)).toBe(403);
  });

  test("refuses a write that no page sent", async () => {
    const headers = { ...FROM_PHONE, "Content-Type": "application/json" };

    expect(await statusOf(headers, JSON_POST)).toBe(403);
  });

  test("refuses a delete that no page sent", async () => {
    expect(await statusOf(FROM_PHONE, { method: "DELETE" })).toBe(403);
  });

  test("refuses a body that a form of another page could send", async () => {
    const headers = { ...FROM_SCREEN, "Content-Type": "text/plain" };

    expect(await statusOf(headers, JSON_POST)).toBe(415);
  });
});
