import { describe, expect, test } from "bun:test";

import {
  AFKCTL_PATH_VARIABLE,
  InvalidAfkctlPathError,
  resolveReleaseWatch,
} from "@/server/infrastructure/afkctl/release-watch-config";
import { VERSION_OVERRIDE_VARIABLE } from "@/server/infrastructure/git/version-override";

const ROOT = "/Users/example/afk-factory";
const FIXED = `v0.2.0@${"0123456789abcdef".repeat(2)}01234567`;

describe("resolveReleaseWatch", () => {
  test("uses the afkctl of the checkout in the production mode", () => {
    expect(resolveReleaseWatch({ NODE_ENV: "production" }, ROOT)).toEqual({
      kind: "on",
      afkctl: `${ROOT}/bin/afkctl`,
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

  test("runs the afkctl that is given, even with a fixed version", () => {
    expect(
      resolveReleaseWatch(
        {
          [VERSION_OVERRIDE_VARIABLE]: FIXED,
          [AFKCTL_PATH_VARIABLE]: "/tmp/fakes/afkctl",
        },
        ROOT,
      ),
    ).toEqual({ kind: "on", afkctl: "/tmp/fakes/afkctl" });
  });

  test("runs the afkctl that is given, even outside the production mode", () => {
    expect(
      resolveReleaseWatch(
        { [AFKCTL_PATH_VARIABLE]: "/tmp/fakes/afkctl" },
        ROOT,
      ),
    ).toEqual({ kind: "on", afkctl: "/tmp/fakes/afkctl" });
  });

  test("treats an empty afkctl path as not given", () => {
    expect(resolveReleaseWatch({ [AFKCTL_PATH_VARIABLE]: "" }, ROOT)).toEqual({
      kind: "off",
    });
  });

  test("treats an empty version as not fixed", () => {
    expect(
      resolveReleaseWatch(
        { NODE_ENV: "production", [VERSION_OVERRIDE_VARIABLE]: "" },
        ROOT,
      ),
    ).toEqual({ kind: "on", afkctl: `${ROOT}/bin/afkctl` });
  });

  test("refuses an afkctl path that is not absolute", () => {
    expect(() =>
      resolveReleaseWatch({ [AFKCTL_PATH_VARIABLE]: "bin/afkctl" }, ROOT),
    ).toThrow(InvalidAfkctlPathError);
  });
});
