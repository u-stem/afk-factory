import { describe, expect, test } from "bun:test";

import { renderToStaticMarkup } from "react-dom/server";

import {
  type FindingEntry,
  RequestFindingsView,
} from "@/client/features/work-items/components/request-findings-view";
import type { ReplyPost } from "@/shared/api-types";

const POSTED: ReplyPost = {
  state: "posted",
  reason: null,
  url: "https://github.com/acme/app/pull/1#discussion_r1",
  retry: false,
  thread: { state: "resolved", reason: null, retry: false },
};

const REPLY = {
  kind: "fix",
  body: "Read the cache once",
  repliedAt: "2026-12-04T09:10:00.000Z",
  post: POSTED,
} as const;

const FINDING: FindingEntry = {
  id: "finding-1",
  kind: "review_finding",
  body: "The second read can see a stale value.",
  github: null,
  finding: {
    location: "src/cache.ts:12",
    label: "nits",
    title: "Reads the cache twice",
    status: "fixed",
  },
  reply: REPLY,
};

function html(entries: readonly FindingEntry[], open = false): string {
  return renderToStaticMarkup(
    <RequestFindingsView
      labelId="findings"
      entries={entries}
      opened={new Set(open ? entries.map(({ id }) => id) : [])}
      onToggle={() => {}}
    />,
  );
}

function textOf(markup: string): string {
  return markup.replaceAll(/<[^>]*>/g, "");
}

describe("RequestFindingsView", () => {
  test("sums up the findings once above the list", () => {
    expect(
      textOf(html([FINDING, { ...FINDING, id: "finding-2" }])),
    ).toStartWith("レビューの指摘2件すべて修正済み");
  });

  test("says only the count when no finding has a status yet", () => {
    const queued: FindingEntry = {
      ...FINDING,
      finding: { ...FINDING.finding, status: null },
      reply: null,
    };

    expect(textOf(html([queued]))).toStartWith(
      "レビューの指摘1件Reads the cache twice",
    );
  });

  test("does not show the reply before its row is opened", () => {
    expect(textOf(html([FINDING]))).not.toContain("Read the cache once");
  });

  test("shows the reply of an opened row", () => {
    expect(textOf(html([FINDING], true))).toContain("Read the cache once");
  });

  test("says what was done on GitHub in one line under the reply", () => {
    expect(textOf(html([FINDING], true))).toContain(
      "GitHub に返信しました · スレッドを解決しました",
    );
  });

  test("links to the comment", () => {
    expect(html([FINDING], true)).toContain(`href="${POSTED.url}"`);
  });

  test("shows no link when the address of the comment is not known", () => {
    const entry: FindingEntry = {
      ...FINDING,
      reply: { ...REPLY, post: { ...POSTED, url: null } },
    };

    expect(html([entry], true)).not.toContain("<a ");
  });

  test("shows only the reply when nothing was written to GitHub", () => {
    const entry: FindingEntry = {
      ...FINDING,
      reply: { ...REPLY, post: null },
    };

    expect(textOf(html([entry], true))).not.toContain("GitHub");
  });

  test("shows that a reply was held while the row is closed", () => {
    const held: FindingEntry = {
      ...FINDING,
      reply: {
        ...REPLY,
        post: {
          ...POSTED,
          state: "held",
          reason: "leak_found",
          url: null,
          thread: null,
        },
      },
    };

    expect(textOf(html([held]))).toContain("GitHub への返信を止めました");
  });

  test("names the kind of a reply when the run failed after it", () => {
    const failed: FindingEntry = {
      ...FINDING,
      finding: { ...FINDING.finding, status: "failed" },
      reply: { ...REPLY, kind: "decline", body: "A matter of taste" },
    };

    expect(textOf(html([failed], true))).toContain("見送りA matter of taste");
  });
});
