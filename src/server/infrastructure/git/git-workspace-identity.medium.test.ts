import { describe, expect, test } from "bun:test";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { placeFakeCommand } from "@tools/test-support/fake-command.test-support";

import {
  cloneDir,
  diverge,
  EDIT_LEFT,
  EDIT_RIGHT,
  folder,
  FULL_NAME,
  gitOk,
  home,
  messageOf,
  origin,
  put,
  TEXT,
  USER,
  useScratch,
  work,
  workspace,
} from "@/server/infrastructure/git/git-workspace-merge.test-support";

useScratch();

describe("readIdentity", () => {
  function writeUserConfig(text: string) {
    writeFileSync(join(home, ".gitconfig"), text);
  }

  test("reads the name and the email address of the global config", async () => {
    writeUserConfig(`[user]\n\tname = ${USER.name}\n\temail = ${USER.email}\n`);

    expect(await workspace().readIdentity()).toEqual({
      name: USER.name,
      email: USER.email,
    });
  });

  test("does not read the config of the clone", async () => {
    writeUserConfig(`[user]\n\tname = ${USER.name}\n\temail = ${USER.email}\n`);
    diverge({
      base: [put("a.txt", TEXT)],
      head: [EDIT_LEFT],
      target: [EDIT_RIGHT],
    });
    gitOk(["push", "--quiet", origin, "trunk", "feature"], work);
    await workspace().sync(FULL_NAME);
    gitOk([
      "config",
      "--file",
      join(cloneDir(), "config"),
      "user.name",
      "Intruder",
    ]);

    expect((await workspace().readIdentity()).name).toBe(USER.name);
  });

  test("does not read a file that the config includes", async () => {
    writeFileSync(
      join(home, "extra"),
      `[user]\n\tname = Included\n\temail = included@example.com\n`,
    );
    writeUserConfig(`[include]\n\tpath = ${join(home, "extra")}\n`);

    expect(await messageOf(workspace().readIdentity())).toContain(
      "the git name or email of the user is not set or not usable",
    );
  });

  test("throws when the user has no git name", async () => {
    writeUserConfig(`[user]\n\temail = ${USER.email}\n`);

    expect(await messageOf(workspace().readIdentity())).toContain(
      "the git name or email of the user is not set or not usable",
    );
  });

  test("throws when the user has a name but no email", async () => {
    writeUserConfig(`[user]\n\tname = ${USER.name}\n`);

    expect(await messageOf(workspace().readIdentity())).toContain(
      "the git name or email of the user is not set or not usable",
    );
  });

  test("throws when there is no config", async () => {
    rmSync(join(home, ".gitconfig"), { force: true });

    expect(await messageOf(workspace().readIdentity())).toContain(
      "the git name or email of the user is not set or not usable",
    );
  });

  test("throws for a name that has a line break", async () => {
    writeUserConfig(`[user]\n\tname = "A\\nB"\n\temail = ${USER.email}\n`);

    expect(await messageOf(workspace().readIdentity())).toContain(
      "not set or not usable",
    );
  });

  test("throws for a name that has an angle bracket", async () => {
    writeUserConfig(`[user]\n\tname = A <b>\n\temail = ${USER.email}\n`);

    expect(await messageOf(workspace().readIdentity())).toContain(
      "not set or not usable",
    );
  });
});

describe("supportsMergeResolution", () => {
  // 偽の git。`git version` にだけ、決めた文を答える。
  function fakeVersion(text: string): Record<string, string> {
    const bin = join(folder, "bin");
    mkdirSync(bin, { recursive: true });
    placeFakeCommand(
      join(bin, "git"),
      [
        `for arg; do if [ "$arg" = version ]; then printf '%s\\n' '${text}'; exit 0; fi; done`,
        `exec "${Bun.which("git")}" "$@"`,
      ].join("\n"),
    );
    return { PATH: `${bin}:${process.env.PATH ?? ""}`, HOME: home };
  }

  test("throws for an output that is not a version", async () => {
    expect(
      await messageOf(
        workspace(fakeVersion("not a git")).supportsMergeResolution(),
      ),
    ).toContain("could not read the version of git");
  });

  test("says that 2.38 can resolve a conflict", async () => {
    expect(
      await workspace(
        fakeVersion("git version 2.38.0"),
      ).supportsMergeResolution(),
    ).toBe(true);
  });

  test("says that 2.37 cannot resolve a conflict", async () => {
    expect(
      await workspace(
        fakeVersion("git version 2.37.9"),
      ).supportsMergeResolution(),
    ).toBe(false);
  });

  test("says that the git of this machine can resolve a conflict", async () => {
    expect(await workspace().supportsMergeResolution()).toBe(true);
  });
});
