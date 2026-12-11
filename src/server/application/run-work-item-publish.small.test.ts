import { describe, expect, test } from "bun:test";

import type { IssueLocation } from "@/server/application/ports/issue-intake-store";
import type { LeakScanInput } from "@/server/application/ports/leak-scanner";
import type { PrText } from "@/server/application/ports/pr-text";
import { RunPaused } from "@/server/application/run-work-item-context";
import {
  BASE,
  BRANCH,
  fakeContext,
  HEAD,
  NO_GIT,
  START,
  TRAILER,
} from "@/server/application/run-work-item-context.test-support";
import {
  publish,
  withRecord,
} from "@/server/application/run-work-item-publish";
import type { Verified } from "@/server/application/run-work-item-verify";
import type { TreeChange } from "@/server/domain/ci-files";

const NOW = new Date("2026-12-09T09:00:00.000Z");
const SIGNED = { sha: HEAD, message: `feat: add search\n\n${TRAILER}` };
const TEXT: PrText = { title: "feat: add search", body: "Added search." };

const VERIFIED: Verified = {
  fixCount: 0,
  commits: HEAD,
  head: HEAD,
  config: { checks: [], protectedPaths: [] },
};

function change(path: string): TreeChange {
  return { status: "M", path, oldMode: "100644", newMode: "100644" };
}

const WORKFLOW = change(".github/workflows/ci.yml");
const MANIFEST = change("package.json");

type Options = {
  /** 範囲の起点。省くと、着手のコミットと違う値。 */
  readonly base?: string;
  /** 比べる起点のコミットごとの、変わったファイル。ないコミットは、変更なし。 */
  readonly changes?: Readonly<Record<string, readonly TreeChange[]>>;
  /** コミットごとの、シンボリックリンクのパス。ないコミットは、リンクなし。 */
  readonly links?: Readonly<Record<string, readonly string[]>>;
  /** 作業項目の元の Issue。省くと、Issue から足した項目ではない。 */
  readonly issue?: IssueLocation;
  /** true なら、作業項目はプロダクトを持たない(プロダクトの行を引けない)。 */
  readonly noProduct?: boolean;
  /** PR のリポジトリの、登録した GitHub の ID。省くと、登録した行がない。 */
  readonly repositoryId?: string;
  /** エージェントが書いた、PR の本文。省くと、`TEXT` の本文。 */
  readonly body?: string;
};

// 準備を終えた実行を、検証を通った後の PR の段階から流し、読んだものと書いたものを記録する。
function setUp(options: Options = {}) {
  const diffFrom: string[] = [];
  const scans: LeakScanInput[] = [];
  const symlinkReads: string[] = [];
  const created: { body: string }[] = [];
  const written: (readonly TreeChange[])[] = [];
  const base = fakeContext(NOW, {
    base: options.base ?? BASE,
    deps: {
      git: {
        ...NO_GIT,
        changesSince: async (_path, from) => {
          diffFrom.push(from);
          return options.changes?.[from] ?? [];
        },
        listSymlinks: async (_fullName, sha) => {
          symlinkReads.push(sha);
          return (options.links?.[sha] ?? []).map((path) => ({ path }));
        },
        currentBranch: async () => BRANCH,
        commitsBetween: async () => [SIGNED],
        isClean: async () => true,
        branchHead: async () => HEAD,
      },
      leaks: {
        scan: async (input) => {
          scans.push(input);
          return { kind: "clean" };
        },
        scanText: async () => ({ kind: "clean" }),
      },
      checkPushTarget: async () => ({ kind: "clear" }),
      pullRequests: {
        push: async () => ({ ok: true, detail: "" }),
        create: async (input) => {
          created.push(input);
          return {
            ok: true,
            number: 7,
            url: "https://github.com/acme/blog/pull/7",
            reused: false,
          };
        },
        findOpen: async () => undefined,
        rewriteBody: async () => ({ ok: true, detail: "" }),
        state: async () => ({
          state: "open",
          mergeable: "mergeable",
          baseRefName: "main",
          headSha: null,
          approved: false,
          autoMerge: false,
        }),
      },
      workItems: {
        findById: () => undefined,
        setStatus: () => true,
        finish: () => true,
        parkForInput: () => false,
      },
      issues: { findByWorkItem: () => options.issue },
      products: {
        findRepository: (productId, fullName) =>
          options.repositoryId === undefined
            ? undefined
            : {
                id: "row-1",
                productId,
                fullName,
                githubId: options.repositoryId,
                lastCheck: null,
              },
        listIntakeProducts: () => ({ products: [], unreadable: [] }),
      },
    },
  });
  const context = options.noProduct
    ? { ...base, item: { ...base.item, effectiveProductId: null } }
    : base;
  const run = () =>
    publish(context, VERIFIED, async (changes) => {
      written.push(changes);
      return { ...TEXT, body: options.body ?? TEXT.body };
    });
  return { run, diffFrom, scans, symlinkReads, created, written };
}

async function thrown(promise: Promise<unknown>): Promise<unknown> {
  return promise.then(
    () => undefined,
    (error: unknown) => error,
  );
}

describe("publish", () => {
  describe("the leak scan", () => {
    test("scans the commits after the range base", async () => {
      const world = setUp();

      await world.run();

      expect(world.scans.map((scan) => scan.from)).toEqual([BASE]);
    });

    test("reads the ignore file from the start commit", async () => {
      const world = setUp();

      await world.run();

      expect(world.scans.map((scan) => scan.ignoreFrom)).toEqual([START]);
    });
  });

  describe("the CI files", () => {
    test("reads the links of the start commit once when the range base is the start commit", async () => {
      const world = setUp({ base: START });

      await world.run();

      expect(world.symlinkReads).toEqual([START]);
    });

    test("reads the links of the range base too, when it is not the start commit", async () => {
      const world = setUp();

      await world.run();

      expect(world.symlinkReads).toEqual([START, BASE]);
    });

    test("pauses the run for any change when a CI link was added before the range base", async () => {
      const world = setUp({
        links: { [BASE]: ["x/action.yml"] },
        changes: { [BASE]: [MANIFEST] },
      });

      expect(await thrown(world.run())).toBeInstanceOf(RunPaused);
    });

    test("does not pause the run for the same change when no CI link was added", async () => {
      const world = setUp({ changes: { [BASE]: [MANIFEST] } });

      await world.run();

      expect(world.created).toHaveLength(1);
    });

    test("flags the whole pull request for a CI link added before the range base", async () => {
      const world = setUp({
        links: { [BASE]: ["x/action.yml"] },
        changes: { [START]: [MANIFEST], [BASE]: [] },
      });

      await world.run();

      expect(world.created[0]?.body).toContain(
        "CI のファイル（ワークフロー、action、シンボリックリンク）を変えた",
      );
    });

    test("pauses the run for a CI file changed after the range base", async () => {
      const world = setUp({ changes: { [BASE]: [WORKFLOW] } });

      expect(await thrown(world.run())).toBeInstanceOf(RunPaused);
    });

    test("does not pause the run for a CI file changed before the range base", async () => {
      const world = setUp({ changes: { [START]: [WORKFLOW] } });

      await world.run();

      expect(world.created).toHaveLength(1);
    });

    test("flags the CI file of the whole pull request", async () => {
      const world = setUp({ changes: { [START]: [WORKFLOW] } });

      await world.run();

      expect(world.created[0]?.body).toContain(
        "CI のファイル（ワークフロー、action、シンボリックリンク）を変えた",
      );
    });
  });

  describe("the changes of the whole pull request", () => {
    test("gives the changes since the start commit to the text writer", async () => {
      const world = setUp({ changes: { [START]: [MANIFEST], [BASE]: [] } });

      await world.run();

      expect(world.written).toEqual([[MANIFEST]]);
    });

    test("flags the changes since the start commit", async () => {
      const world = setUp({ changes: { [START]: [MANIFEST], [BASE]: [] } });

      await world.run();

      expect(world.created[0]?.body).toContain(
        "依存の宣言かロックファイルを変えた",
      );
    });
  });

  describe("the diff reads", () => {
    test("reads the diff from the start commit and from the range base", async () => {
      const world = setUp();

      await world.run();

      expect(world.diffFrom).toEqual([START, BASE]);
    });

    test("reads the diff once when the range base is the start commit", async () => {
      const world = setUp({ base: START });

      await world.run();

      expect(world.diffFrom).toEqual([START]);
    });
  });
});

describe("the line that closes the Issue", () => {
  const ISSUE = {
    id: "I_27",
    repository: "acme/blog",
    repositoryId: "R_1",
    number: 27,
    url: "https://github.com/acme/blog/issues/27",
  };

  test("is put after the text of the agent and before the record", async () => {
    const world = setUp({ issue: ISSUE });

    await world.run();

    expect(world.created[0]?.body).toStartWith(
      "Added search.\n\nCloses #27\n\n<details>",
    );
  });

  test("is not put for an Issue of another repository", async () => {
    const world = setUp({ issue: { ...ISSUE, repository: "acme/news" } });

    await world.run();

    expect(world.created[0]?.body).not.toContain("Closes");
  });

  test("is put when the registered ID is the ID of the repository of the Issue", async () => {
    const world = setUp({ issue: ISSUE, repositoryId: "R_1" });

    await world.run();

    expect(world.created[0]?.body).toContain("\n\nCloses #27\n\n");
  });

  test("is put by the name of the repository when the work item has no product to read an ID from", async () => {
    const world = setUp({ issue: ISSUE, noProduct: true });

    await world.run();

    expect(world.created[0]?.body).toContain("\n\nCloses #27\n\n");
  });

  test("is not put when the registered ID is of another repository with the same name", async () => {
    const world = setUp({ issue: ISSUE, repositoryId: "R_2" });

    await world.run();

    expect(world.created[0]?.body).not.toContain("Closes");
  });

  test("is not put in the pull request of a work item that did not come from an Issue", async () => {
    const world = setUp();

    await world.run();

    expect(world.created[0]?.body).not.toContain("Closes");
  });

  test("is written once when the agent already wrote it", async () => {
    const world = setUp({ issue: ISSUE, body: "Added search.\n\nCloses #27" });

    await world.run();

    expect(
      world.created[0]?.body
        .split("\n")
        .filter((line) => line === "Closes #27"),
    ).toHaveLength(1);
  });

  test("is not put when the agent wrote another closing word for the same Issue", async () => {
    const world = setUp({ issue: ISSUE, body: "Added search.\n\nfixes #27" });

    await world.run();

    expect(world.created[0]?.body).not.toContain("Closes");
  });

  test("is put after the blocks that the agent left open are closed", async () => {
    const world = setUp({ issue: ISSUE, body: "<!-- left open" });

    await world.run();

    expect(world.created[0]?.body).toStartWith(
      "<!-- left open\n\n-->\n\nCloses #27\n\n<details>",
    );
  });
});

describe("withRecord", () => {
  const OLD =
    "<details>\n\n<summary>ファクトリーの記録</summary>\n\n古い記録\n\n</details>";
  const RECORD =
    "<details>\n\n<summary>ファクトリーの記録</summary>\n\n新しい記録\n\n</details>";

  test("replaces the record and keeps the text above it", () => {
    expect(withRecord(`本文\n\n${OLD}`, RECORD)).toBe(`本文\n\n${RECORD}`);
  });

  test("keeps the text a person added below the record", () => {
    expect(withRecord(`本文\n\n${OLD}\n\nFixes #12`, RECORD)).toBe(
      `本文\n\n${RECORD}\n\nFixes #12`,
    );
  });

  test("keeps the text below the record byte for byte, with its trailing blanks", () => {
    expect(withRecord(`本文\n\n${OLD}\n\n\nFixes #12  \n\n`, RECORD)).toBe(
      `本文\n\n${RECORD}\n\n\nFixes #12  \n\n`,
    );
  });

  test("does not change the line endings of the text outside the record", () => {
    const body = `本文\r\n\r\n${OLD.replaceAll("\n", "\r\n")}\r\n\r\nFixes #12\r\n`;

    expect(withRecord(body, RECORD)).toBe(
      `本文\r\n\r\n${RECORD}\r\n\r\nFixes #12\r\n`,
    );
  });

  test("replaces only the last record when an earlier one is quoted above", () => {
    expect(withRecord(`${OLD}\n\n本文\n\n${OLD}\n\n後`, RECORD)).toBe(
      `${OLD}\n\n本文\n\n${RECORD}\n\n後`,
    );
  });

  test("appends the record when the body has none", () => {
    expect(withRecord("本文", RECORD)).toBe(`本文\n\n${RECORD}`);
  });

  test("closes a block that the body left open before it appends the record", () => {
    expect(withRecord("<details>本文", RECORD)).toBe(
      `<details>本文\n\n</details>\n\n${RECORD}`,
    );
  });

  test("keeps a line above the record once when it replaces the record", () => {
    expect(withRecord(`本文\n\nCloses #27\n\n${OLD}`, RECORD)).toBe(
      `本文\n\nCloses #27\n\n${RECORD}`,
    );
  });

  test("keeps a line above the record when the record has no closing tag", () => {
    expect(
      withRecord(
        "本文\n\nCloses #27\n\n<details>\n\n<summary>ファクトリーの記録</summary>\n\n壊れた記録",
        RECORD,
      ),
    ).toBe(`本文\n\nCloses #27\n\n${RECORD}`);
  });

  test("keeps a line above the record when a person removed the record", () => {
    expect(withRecord("本文\n\nCloses #27", RECORD)).toBe(
      `本文\n\nCloses #27\n\n${RECORD}`,
    );
  });

  test("cuts to the end when the record has no closing tag", () => {
    expect(
      withRecord(
        "本文\n\n<details>\n\n<summary>ファクトリーの記録</summary>\n\n壊れた記録\n\nFixes #12",
        RECORD,
      ),
    ).toBe(`本文\n\n${RECORD}`);
  });
});
