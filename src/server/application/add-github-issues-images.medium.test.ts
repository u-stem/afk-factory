import { afterEach, beforeEach, describe, expect, test } from "bun:test";

import { sql } from "drizzle-orm";

import { createAddGithubIssues } from "@/server/application/add-github-issues";
import type { FetchedIssueImage } from "@/server/application/ports/issue-image-fetcher";
import { createReadIssueImages } from "@/server/application/read-issue-images";
import type { GithubIssue } from "@/server/domain/issue-intake";
import type { AppDatabase } from "@/server/infrastructure/db/open-database";
import { createSqliteFactorySettingsRepository } from "@/server/infrastructure/db/sqlite-factory-settings-repository";
import { createSqliteIssueIntakeStore } from "@/server/infrastructure/db/sqlite-issue-intake-store";
import { createSqliteProductRepository } from "@/server/infrastructure/db/sqlite-product-repository";
import { createSqliteWorkItemRepository } from "@/server/infrastructure/db/sqlite-work-item-repository";
import { openTestDatabase } from "@/server/infrastructure/db/test-database.test-support";
import {
  imageAddressesOfRenderedHtml,
  markdownOfRenderedHtml,
} from "@/server/infrastructure/markdown/rendered-html";
import { systemClock } from "@/server/infrastructure/system-clock";

const CREATED_AT = new Date("2026-12-01T00:00:00.000Z");
const LABELED_AT = new Date("2026-12-09T10:00:00.000Z");
const STARTED_AT = new Date("2026-12-09T13:00:00.000Z");
const ME = { kind: "user", id: "U_me" } as const;
const HOST = "https://private-user-images.githubusercontent.com/1";
const TAKEN: FetchedIssueImage = {
  ok: true,
  image: { mediaType: "image/png", data: new Uint8Array([1]) },
};

let db: AppDatabase;
let logs: string[];
let mayStart: number;
let now: number;
let ids: number;

beforeEach(() => {
  db = openTestDatabase();
  logs = [];
  mayStart = 0;
  ids = 0;
  now = STARTED_AT.getTime();
  settings().update({ issueIntake: true }, "api");
  products().add({
    id: "p1",
    name: "Blog",
    createdAt: CREATED_AT,
    updatedAt: CREATED_AT,
  });
  products().addRepository({
    id: "r1",
    productId: "p1",
    fullName: "acme/blog",
    githubId: "R_1",
    createdAt: CREATED_AT,
  });
});

afterEach(() => {
  db.$client.close();
});

function settings() {
  return createSqliteFactorySettingsRepository(db, { clock: systemClock });
}

function products() {
  return createSqliteProductRepository(db, {
    clock: systemClock,
    entry: "api",
  });
}

function issue(number: number, ...addresses: string[]): GithubIssue {
  return {
    readable: true,
    id: `I_${number}`,
    number,
    url: `https://github.com/acme/blog/issues/${number}`,
    title: `Title ${number}`,
    body: "Body",
    bodyHtml: addresses.map((address) => `<img src="${address}">`).join(""),
    author: ME,
    labels: ["afk-agent"],
    events: [
      {
        kind: "labeled",
        label: "afk-agent",
        at: LABELED_AT,
        actor: ME,
        labelUpdatedAt: LABELED_AT,
      },
    ],
    eventsTruncated: false,
    edits: [],
    editsTotal: 0,
    lastEdit: null,
  };
}

// 1回分を流す関数を作る。`answer` は、画像を取りに来たときの答え。
function round(
  issues: readonly GithubIssue[],
  answer: (address: string) => FetchedIssueImage = () => TAKEN,
) {
  const clock = { now: () => new Date(now) };
  return createAddGithubIssues({
    settings: settings(),
    products: products(),
    workItems: createSqliteWorkItemRepository(db),
    github: {
      readLabeledIssues: async () => ({
        ok: true,
        value: {
          viewerId: ME.id,
          repository: { id: "R_1", fullName: "acme/blog" },
          labelExists: true,
          issues,
          truncated: false,
        },
      }),
      createLabel: async () => ({ ok: true, outcome: "exists" }),
    },
    markdownOfRendered: markdownOfRenderedHtml,
    startImageRound: createReadIssueImages({
      addressesOfRendered: imageAddressesOfRenderedHtml,
      fetcher: { fetch: async (address) => answer(address) },
      clock,
      held: () => false,
    }),
    store: createSqliteIssueIntakeStore(db, () => {}),
    clock,
    idGenerator: { generate: () => `id-${(ids += 1)}` },
    onMayStart: () => {
      mayStart += 1;
    },
    log: (message) => logs.push(message),
    onError: (error) => {
      throw error;
    },
  });
}

function titles(): unknown[] {
  return db.values(sql`SELECT title FROM work_items ORDER BY number`).flat();
}

function saved() {
  return {
    items: titles(),
    images: db.values(
      sql`SELECT position, media_type, source_url FROM work_item_images ORDER BY position`,
    ),
    failures: db.values(
      sql`SELECT reason, count FROM work_item_image_failures ORDER BY reason`,
    ),
  };
}

describe("the images of an Issue", () => {
  test("are saved with the work item, without their tokens", async () => {
    await round([issue(1, `${HOST}/a.png?jwt=k`, `${HOST}/b.png?jwt=k`)])();

    expect(saved()).toEqual({
      items: ["Title 1"],
      images: [
        [0, "image/png", `${HOST}/a.png`],
        [1, "image/png", `${HOST}/b.png`],
      ],
      failures: [],
    });
  });

  test("do not keep the work item out when some cannot be taken", async () => {
    await round(
      [issue(1, `${HOST}/a.png`, `${HOST}/b.png`, "https://example.com/c.png")],
      (address) =>
        address === `${HOST}/a.png`
          ? { ok: false, reason: "fetch_failed" }
          : TAKEN,
    )();

    expect(saved()).toEqual({
      items: ["Title 1"],
      images: [[0, "image/png", `${HOST}/b.png`]],
      failures: [
        ["fetch_failed", 1],
        ["not_attachment", 1],
      ],
    });
  });

  test("are logged by reason and count, without an address", async () => {
    await round([issue(1, `${HOST}/a.png?jwt=k`)], () => ({
      ok: false,
      reason: "too_large",
    }))();

    expect(logs).toEqual([
      "Added the Issue acme/blog#1 as a work item",
      "Did not take some images of the Issue acme/blog#1: too_large 1",
    ]);
  });

  test("stay as they were when the Issue changes later", async () => {
    await round([issue(1, `${HOST}/a.png`)])();

    await round([issue(1, `${HOST}/b.png`)])();

    expect(saved().images).toEqual([[0, "image/png", `${HOST}/a.png`]]);
  });

  test("do not move the start of the watch for changes past the reading of the Issue", async () => {
    await round([issue(1, `${HOST}/a.png`)], () => {
      now += 10_000;
      return TAKEN;
    })();

    expect(db.values(sql`SELECT decided_at FROM github_issues`)).toEqual([
      [STARTED_AT.getTime()],
    ]);
  });
});

describe("what changes while the images are read", () => {
  test("adds nothing more when the switch was turned off, and starts what was added", async () => {
    const outcome = await round(
      [issue(1), issue(2, `${HOST}/a.png`), issue(3)],
      () => {
        settings().update({ issueIntake: false }, "api");
        return TAKEN;
      },
    )();

    expect({ outcome, items: titles(), mayStart }).toEqual({
      outcome: { kind: "off" },
      items: ["Title 1"],
      mayStart: 1,
    });
  });

  test("leaves the Issue for a later round when its product disappeared", async () => {
    await round([issue(1, `${HOST}/a.png`)], () => {
      products().markDeleted("p1", CREATED_AT);
      return TAKEN;
    })();

    expect({ items: titles(), logs }).toEqual({
      items: [],
      logs: ["Skipped the Issue acme/blog#1: could not place it"],
    });
  });

  test("leaves the Issue for a later round when the cap was reached", async () => {
    await round([issue(1), issue(2, `${HOST}/a.png`)], () => {
      settings().update({ issueOpenItemLimit: 1 }, "api");
      return TAKEN;
    })();

    expect(titles()).toEqual(["Title 1"]);
  });
});

describe("an Issue that the cap keeps out", () => {
  test("does not get its images fetched", async () => {
    settings().update({ issueOpenItemLimit: 1 }, "api");
    const fetched: string[] = [];

    await round([issue(1), issue(2, `${HOST}/a.png`)], (address) => {
      fetched.push(address);
      return TAKEN;
    })();

    expect(fetched).toEqual([]);
  });
});

describe("a round that has no time left for images", () => {
  const slow = () => {
    now += 50_000;
    return TAKEN;
  };

  test("leaves the Issues with images and still adds the others", async () => {
    await round(
      [issue(1, `${HOST}/a.png`), issue(2, `${HOST}/b.png`), issue(3)],
      slow,
    )();

    expect({ items: titles(), logs }).toEqual({
      items: ["Title 1", "Title 3"],
      logs: [
        "Added the Issue acme/blog#1 as a work item",
        "Added the Issue acme/blog#3 as a work item",
        "Left 1 Issue(s) of acme/blog for a later round: their images could not be waited for in this round",
      ],
    });
  });

  test("adds the Issues that it left in the next round", async () => {
    const issues = [issue(1, `${HOST}/a.png`), issue(2, `${HOST}/b.png`)];
    await round(issues, slow)();

    await round(issues, slow)();

    expect(titles()).toEqual(["Title 1", "Title 2"]);
  });
});
