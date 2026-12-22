import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { type Fakes, writeFakes } from "./fakes";
import { commitToOrigin, createOrigins } from "./origins";

let root: string;
let fakes: Fakes;

beforeEach(async () => {
  root = mkdtempSync(join(tmpdir(), "origins-"));
  const git = Bun.which("git");
  if (git === null) throw new Error("git is not on the PATH");
  fakes = await writeFakes(join(root, "fakes"), git);
  await createOrigins(fakes);
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

describe("commitToOrigin", () => {
  test("puts the file on the default branch of the origin", async () => {
    await commitToOrigin(fakes, "acme/store-web", { "notes.md": "added\n" });

    const shown =
      await Bun.$`git --git-dir=${join(fakes.origins, "acme/store-web.git")} show main:notes.md`.text();

    expect(shown).toBe("added\n");
  });
});
