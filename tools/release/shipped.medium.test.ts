import { describe, expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { join } from "node:path";

import { z } from "zod";

import { isShipped, UNUSED_FILES, UNUSED_FOLDERS } from "./shipped";

const ROOT = join(import.meta.dir, "..", "..");

const Bunfig = z.object({
  serve: z.object({ static: z.object({ plugins: z.array(z.string()) }) }),
});

describe("the places that the service does not use", () => {
  test.each([...UNUSED_FOLDERS, ...UNUSED_FILES])("%s is there", (path) => {
    expect(existsSync(join(ROOT, path))).toBe(true);
  });

  test("leave out the plugins that build the screen", async () => {
    const bunfig = Bunfig.parse(
      Bun.TOML.parse(await Bun.file(join(ROOT, "bunfig.toml")).text()),
    );
    const files = bunfig.serve.static.plugins.filter((name) =>
      name.startsWith("./"),
    );

    expect([
      files.length > 0,
      files.filter((file) => !isShipped(file.slice("./".length))),
    ]).toEqual([true, []]);
  });

  // `tools/build/` は使うが、ほかの `tools/` は使わないとみなすため。
  test("are not read by what builds the screen", async () => {
    const files = [
      ...new Bun.Glob("tools/build/*.ts").scanSync({ cwd: ROOT }),
    ].filter((file) => isShipped(file) && !file.includes(".fixture."));
    const sources = await Promise.all(
      files.map((file) => Bun.file(join(ROOT, file)).text()),
    );

    expect([
      files.length > 0,
      files.filter((_file, index) =>
        /["'](?:@tools\/|@e2e\/|\.\.\/)/.test(sources[index] ?? ""),
      ),
    ]).toEqual([true, []]);
  });
});
