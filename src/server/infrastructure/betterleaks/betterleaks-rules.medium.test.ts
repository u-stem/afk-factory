import { describe, expect, test } from "bun:test";

import {
  scanner,
  useScratch,
} from "@/server/infrastructure/betterleaks/betterleaks-scanner.test-support";

useScratch();

const LETTERS =
  "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";

// ルールに当たる値。ソースに続けて書くと、リポジトリ自身の走査に当たるので、実行時に組み立てる。
function value(length: number, chars = LETTERS): string {
  return Array.from(
    { length },
    (_, i) => chars[(i * 17 + ((i * i) % 23) + 5) % chars.length],
  ).join("");
}

function scanBody(body: string) {
  return scanner().scanText({
    title: "feat: x",
    body,
    signal: new AbortController().signal,
  });
}

// `rules.toml` が足すルールを、組になる値やサービスの名前なしで確かめる。
describe("rules.toml", () => {
  test.each([
    ["alibaba-secret-key", `ALIBABA_CLOUD_ACCESS_KEY_SECRET=${value(30)}`],
    ["algolia-api-key", `ALGOLIA_ADMIN_KEY=${value(32, "0123456789abcdef")}`],
    ["artifactory-api-key", `login("${["AKC", "p"].join("")}${value(69)}")`],
    [
      "artifactory-reference-token",
      `login("${["cmV", "md"].join("")}${value(59)}")`,
    ],
    [
      "azure-ad-client-secret",
      `AZURE_CLIENT_SECRET=${value(3)}${["8", "Q~"].join("")}${value(34)}`,
    ],
    [
      "clickhouse-cloud-api-secret-key",
      `login("${["4b", "1d"].join("")}${value(38)}")`,
    ],
    [
      "planetscale-api-token",
      `login("${["pscale", "tkn"].join("_")}_${value(43)}")`,
    ],
    [
      "twilio-api-key",
      `login("${["S", "K"].join("")}${value(32, "0123456789abcdef")}")`,
    ],
  ])("reports %s without its companion value", async (rule, line) => {
    const result = await scanBody(line);

    expect(
      result.kind === "found" ? result.findings.map((hit) => hit.rule) : [],
    ).toContain(rule);
  });

  test.each([
    ["a random password", `DB_PASSWORD=${value(20)}`],
    [
      "a random password in a connection string",
      `DATABASE_URL=postgres://app:${value(20)}@db.internal:5432/app`,
    ],
    [
      "a short password with symbols",
      `db_password = "${["xK9#", "mQ2$", "vL7"].join("")}"`,
    ],
    [
      "a short password in a connection string",
      `REDIS_URL=rediss://default:${["aB3dE5", "gH7jK"].join("")}@cache.internal:6380`,
    ],
  ])("reports %s", async (_case, line) => {
    expect((await scanBody(line)).kind).toBe("found");
  });

  test.each([
    "DATABASE_URL=postgres://postgres:postgres@localhost:5432/app",
    "DATABASE_URL=postgres://app:app@db:5432/app",
    "REDIS_URL=redis://:devpassword@localhost:6379",
    "POSTGRES_PASSWORD: postgres",
    'const password = "correct-horse-battery";',
    "MYSQL_PASSWORD=changeme123",
  ])("passes the development value in %s", async (line) => {
    expect(await scanBody(line)).toEqual({ kind: "clean" });
  });
});
