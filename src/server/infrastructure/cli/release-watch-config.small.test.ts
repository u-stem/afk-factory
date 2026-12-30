import { describe, expect, test } from "bun:test";

import {
  CLI_PATH_VARIABLE,
  InvalidCliPathError,
  resolveReleaseWatch,
} from "@/server/infrastructure/cli/release-watch-config";
import { VERSION_OVERRIDE_VARIABLE } from "@/server/infrastructure/git/version-override";

const ROOT = "/Users/example/afk-factory";
const FIXED = `v0.2.0@${"0123456789abcdef".repeat(2)}01234567`;

describe("resolveReleaseWatch", () => {
  test("uses the CLI of the checkout in the production mode", () => {
    expect(resolveReleaseWatch({ NODE_ENV: "production" }, ROOT)).toEqual({
      kind: "on",
      cli: `${ROOT}/bin/afktory`,
    });
  });

  test("does not run outside the production mode", () => {
    expect(resolveReleaseWatch({}, ROOT)).toEqual({ kind: "off" });
  });

  test("does not run when only the version is fixed", () => {
    expect(
      resolveReleaseWatch(
        { NODE_ENV: "production", [VERSION_OVERRIDE_VARIABLE]: FIXED },
        ROOT,
      ),
    ).toEqual({ kind: "off" });
  });

  test("does not run when the version is fixed outside the production mode", () => {
    expect(
      resolveReleaseWatch({ [VERSION_OVERRIDE_VARIABLE]: FIXED }, ROOT),
    ).toEqual({ kind: "off" });
  });

  test("runs the CLI that is given, even with a fixed version", () => {
    expect(
      resolveReleaseWatch(
        {
          [VERSION_OVERRIDE_VARIABLE]: FIXED,
          [CLI_PATH_VARIABLE]: "/tmp/fakes/afktory",
        },
        ROOT,
      ),
    ).toEqual({ kind: "on", cli: "/tmp/fakes/afktory" });
  });

  test("runs the CLI that is given, even outside the production mode", () => {
    expect(
      resolveReleaseWatch({ [CLI_PATH_VARIABLE]: "/tmp/fakes/afktory" }, ROOT),
    ).toEqual({ kind: "on", cli: "/tmp/fakes/afktory" });
  });

  test("treats an empty the CLI path as not given", () => {
    expect(resolveReleaseWatch({ [CLI_PATH_VARIABLE]: "" }, ROOT)).toEqual({
      kind: "off",
    });
  });

  test("treats an empty version as not fixed", () => {
    expect(
      resolveReleaseWatch(
        { NODE_ENV: "production", [VERSION_OVERRIDE_VARIABLE]: "" },
        ROOT,
      ),
    ).toEqual({ kind: "on", cli: `${ROOT}/bin/afktory` });
  });

  test("refuses an CLI path that is not absolute", () => {
    expect(() =>
      resolveReleaseWatch({ [CLI_PATH_VARIABLE]: "bin/afktory" }, ROOT),
    ).toThrow(InvalidCliPathError);
  });
});
