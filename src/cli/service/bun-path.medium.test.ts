import { afterEach, describe, expect, test } from "bun:test";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { placeFakeCommand } from "@tools/test-support/fake-command.test-support";

import { resolveBun } from "@/cli/service/bun-path";

// 本物の `mise` は動かさない。テストが一時フォルダに置いた偽の `mise` を、PATH の先頭にして動かす。
const folders: string[] = [];

afterEach(async () => {
  await Promise.all(
    folders
      .splice(0)
      .map((folder) => rm(folder, { recursive: true, force: true })),
  );
});

async function stubMise(body: string) {
  const folder = await mkdtemp(join(tmpdir(), "afktory-mise-"));
  folders.push(folder);
  const record = join(folder, "args.txt");
  placeFakeCommand(
    join(folder, "mise"),
    `printf '%s\\n' "$@" > '${record}'\n${body}`,
  );
  return { env: { PATH: `${folder}:/usr/bin:/bin` }, record, folder };
}

describe("resolveBun", () => {
  test("asks mise which bun the checkout pins", async () => {
    const { env, record } = await stubMise("echo /opt/bun/bin/bun");

    await resolveBun("/Users/example/repo", env);

    expect(await readFile(record, "utf8")).toBe(
      "-C\n/Users/example/repo\nwhich\nbun\n",
    );
  });

  test("returns the path that mise prints", async () => {
    const { env } = await stubMise("echo /opt/bun/bin/bun");

    expect(await resolveBun("/r", env)).toBe("/opt/bun/bin/bun");
  });

  test("runs mise in a process group of its own", async () => {
    // 端末の Ctrl-C は、CLI と同じグループの子に届く。自分が先頭のグループなら、届かない。
    const { env } = await stubMise('echo "$$ $(/bin/ps -o pgid= -p $$)"');

    const answer = await resolveBun("/r", env);

    const [pid, group] = (answer ?? "").split(/\s+/);
    expect(group).toBe(pid);
  });

  test("gives nothing when mise fails", async () => {
    const { env } = await stubMise("echo oops >&2; exit 1");

    expect(await resolveBun("/r", env)).toBeUndefined();
  });

  test("gives nothing when mise prints nothing", async () => {
    const { env } = await stubMise("exit 0");

    expect(await resolveBun("/r", env)).toBeUndefined();
  });

  test("gives nothing when mise is not on the PATH", async () => {
    const { folder } = await stubMise("exit 0");

    expect(
      await resolveBun("/r", { PATH: join(folder, "nowhere") }),
    ).toBeUndefined();
  });

  test("gives nothing when mise does not answer in time", async () => {
    const { env } = await stubMise("while :; do :; done");

    expect(await resolveBun("/r", env, 300)).toBeUndefined();
    // 渡した時間を使わなければ、既定の時間切れ(10秒)で同じ結果になる。それより短く決めて、落ちるようにする。
  }, 8000);

  test("ignores variables that have no value", async () => {
    const { env } = await stubMise("echo /opt/bun/bin/bun");

    expect(await resolveBun("/r", { ...env, UNSET: undefined })).toBe(
      "/opt/bun/bin/bun",
    );
  });
});
