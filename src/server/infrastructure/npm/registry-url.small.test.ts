import { describe, expect, test } from "bun:test";

import {
  InvalidRegistryUrlError,
  REGISTRY_URL_VARIABLE,
  resolveRegistryUrl,
} from "@/server/infrastructure/npm/registry-url";

describe("resolveRegistryUrl", () => {
  test("uses the public registry when the variable is not set", () => {
    expect(resolveRegistryUrl({})).toBeUndefined();
  });

  test("uses the public registry when the variable is empty", () => {
    expect(resolveRegistryUrl({ [REGISTRY_URL_VARIABLE]: "" })).toBeUndefined();
  });

  test.each([
    "http://127.0.0.1:4873",
    "http://127.0.0.1:4873/",
    "http://localhost:4873",
    "http://[::1]:4873",
  ])("accepts the loopback address %s", (value) => {
    expect(resolveRegistryUrl({ [REGISTRY_URL_VARIABLE]: value })).toBe(value);
  });

  test.each([
    ["the public registry", "https://registry.npmjs.org"],
    ["a mirror", "https://npm.example.com"],
    ["a plain http host", "http://example.com:4873"],
    ["a loopback address without a port", "http://127.0.0.1"],
    ["a loopback address with a path", "http://127.0.0.1:4873/x"],
    ["a loopback address with a port of 0", "http://127.0.0.1:0"],
    ["a loopback address with a port above 65535", "http://127.0.0.1:65536"],
    [
      "a host that only starts like a loopback address",
      "http://127.0.0.1.evil.test:80",
    ],
    ["credentials in front of the host", "http://user@127.0.0.1:4873"],
    ["something that is not a URL", "registry"],
  ])("refuses %s", (_case, value) => {
    expect(() =>
      resolveRegistryUrl({ [REGISTRY_URL_VARIABLE]: value }),
    ).toThrow(InvalidRegistryUrlError);
  });
});
