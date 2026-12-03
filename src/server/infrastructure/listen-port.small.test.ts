import { describe, expect, test } from "bun:test";

import {
  DEVELOPMENT_PORT,
  findPortOverride,
  InvalidPortError,
  isAddressInUseError,
  PRODUCTION_PORT,
  resolveListenPort,
} from "@/server/infrastructure/listen-port";

describe("resolveListenPort", () => {
  test("listens on the production port in production", () => {
    expect(resolveListenPort({}, false)).toBe(PRODUCTION_PORT);
  });

  test("listens on the development port in development", () => {
    expect(resolveListenPort({}, true)).toBe(DEVELOPMENT_PORT);
  });

  test("uses different ports for production and development", () => {
    expect(PRODUCTION_PORT).not.toBe(DEVELOPMENT_PORT);
  });

  test.each<[string, boolean]>([
    ["production", false],
    ["development", true],
  ])("prefers PORT over the default (%s)", (_case, development) => {
    expect(resolveListenPort({ PORT: "8080" }, development)).toBe(8080);
  });

  test("prefers BUN_PORT over PORT, as Bun does", () => {
    const env = { BUN_PORT: "9000", PORT: "8080" };

    expect(resolveListenPort(env, true)).toBe(9000);
  });

  test.each<[string, Record<string, string>]>([
    ["empty PORT", { PORT: "" }],
    ["empty BUN_PORT", { BUN_PORT: "" }],
    ["both empty", { BUN_PORT: "", PORT: "" }],
  ])("treats an empty value as unset (%s)", (_case, env) => {
    expect(resolveListenPort(env, true)).toBe(DEVELOPMENT_PORT);
  });

  test("falls back to PORT when BUN_PORT is empty", () => {
    const env = { BUN_PORT: "", PORT: "8080" };

    expect(resolveListenPort(env, true)).toBe(8080);
  });

  test.each<[string, string, number]>([
    ["OS-assigned port", "0", 0],
    ["lowest port", "1", 1],
    ["highest port", "65535", 65535],
    ["leading zeros", "0080", 80],
  ])("accepts a valid port (%s)", (_case, value, port) => {
    expect(resolveListenPort({ PORT: value }, true)).toBe(port);
  });

  test.each([
    ["one above the highest port", "65536"],
    ["negative", "-1"],
    ["decimal", "80.5"],
    ["words", "abc"],
    ["trailing text", "80abc"],
    ["surrounding spaces", " 80 "],
    ["exponent", "1e3"],
    ["hexadecimal", "0x50"],
    ["too many digits", "000080"],
  ])("rejects an invalid port (%s)", (_case, value) => {
    expect(() => resolveListenPort({ PORT: value }, true)).toThrow(
      InvalidPortError,
    );
  });

  test("names the variable and its value when PORT is invalid", () => {
    expect(() => resolveListenPort({ PORT: "abc" }, true)).toThrow(
      'Invalid PORT "abc": expected an integer from 0 to 65535.',
    );
  });

  test("names BUN_PORT when BUN_PORT is invalid", () => {
    const env = { BUN_PORT: "abc", PORT: "8080" };

    expect(() => resolveListenPort(env, true)).toThrow(
      'Invalid BUN_PORT "abc": expected an integer from 0 to 65535.',
    );
  });
});

describe("findPortOverride", () => {
  test("returns BUN_PORT before PORT", () => {
    const env = { BUN_PORT: "9000", PORT: "8080" };

    expect(findPortOverride(env)).toEqual({
      variable: "BUN_PORT",
      value: "9000",
    });
  });

  test("returns PORT when BUN_PORT is empty", () => {
    const env = { BUN_PORT: "", PORT: "8080" };

    expect(findPortOverride(env)).toEqual({ variable: "PORT", value: "8080" });
  });

  test("returns undefined when neither is set", () => {
    expect(findPortOverride({ PORT: "" })).toBeUndefined();
  });
});

describe("isAddressInUseError", () => {
  test("recognizes the error Bun throws for a port in use", () => {
    const error = Object.assign(new Error("Failed to start server."), {
      code: "EADDRINUSE",
    });

    expect(isAddressInUseError(error)).toBe(true);
  });

  test.each<[string, unknown]>([
    ["another code", Object.assign(new Error("x"), { code: "EACCES" })],
    ["no code", new Error("x")],
    ["a non-error value", "EADDRINUSE"],
    ["null", null],
  ])("rejects %s", (_case, error) => {
    expect(isAddressInUseError(error)).toBe(false);
  });
});
