import { afterEach, beforeEach, expect, test } from "bun:test";
import {
  mkdtempSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { createFiles } from "@/cli/service/files";
import { fakeHost } from "@/cli/service/service.test-support";
import {
  markingStop,
  stopMarkPathOf as cliPathOf,
} from "@/cli/service/stop-mark";
import { STOP_MARKERS } from "@/server/domain/server-start";
import { lockTargetOf } from "@/server/infrastructure/db/database-lock";
import {
  createStopMarks,
  stopMarkPathOf,
} from "@/server/infrastructure/stop-mark";

// 層の規則で、CLI は server の内側を import できない。止める印の場所と形は、両方に書いてある。
// CLI が本物のファイルに書いたものを、サーバーの読み方に通して、食い違いを見つける。

const AT = Date.UTC(2026, 11, 25, 9, 0, 0);
let dir: string;

beforeEach(() => {
  dir = realpathSync(mkdtempSync(join(tmpdir(), "afk-factory-stop-parity-")));
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

const failOnError = (error: unknown) => {
  throw error;
};

async function stop(
  database: string,
  by: Parameters<typeof markingStop>[1]["by"],
): Promise<void> {
  const holder = {
    pid: 4242,
    startedAt: "2026-12-18T01:02:03.000Z",
    port: null,
    checkout: "/Users/example/repo",
    tag: null,
    commit: null,
  };
  const host = {
    ...fakeHost({ databaseLock: { kind: "held", holder } }).host,
    files: createFiles(),
    now: () => AT,
  };
  await markingStop(
    host,
    { database, servicePid: undefined, by },
    failOnError,
    async () => undefined,
  );
}

// CLI が知る印の種類。CLI に種類を足して、ここに足し忘れると、型検査で落ちる。
const CLI_MARKERS: Readonly<
  Record<Parameters<typeof markingStop>[1]["by"], true>
> = { update: true, manual: true };

test("both sides know the same marks", () => {
  expect(Object.keys(CLI_MARKERS).toSorted()).toEqual(
    [...STOP_MARKERS].toSorted(),
  );
});

test("both sides name the same file", () => {
  expect(cliPathOf("/data/a.db")).toBe(stopMarkPathOf("/data/a.db"));
});

test.each([...STOP_MARKERS])(
  "the server reads a mark of %s that the CLI wrote",
  async (by) => {
    const database = join(dir, "afk-factory.db");
    writeFileSync(database, "");
    await stop(database, by);

    expect(createStopMarks(database, failOnError).read()).toEqual([
      { pid: 4242, by, at: new Date(AT), confirmed: true },
    ]);
  },
);

test("the server finds the mark when the database is a symbolic link", async () => {
  const link = join(dir, "link.db");
  writeFileSync(join(dir, "real.db"), "");
  symlinkSync(join(dir, "real.db"), link);
  await stop(link, "manual");

  expect(createStopMarks(lockTargetOf(link), failOnError).read()).toHaveLength(
    1,
  );
});
