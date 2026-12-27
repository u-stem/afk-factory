import { describe, expect, test } from "bun:test";

import { renderToStaticMarkup } from "react-dom/server";

import {
  type QueuedRequest,
  RequestContent,
} from "@/client/features/work-items/components/attempt-request-content";
import type { ReplyPost } from "@/shared/api-types";

type Entry = QueuedRequest["entries"][number];

const POSTED: ReplyPost = {
  state: "posted",
  reason: null,
  url: "https://github.com/acme/app/pull/1#discussion_r1",
  retry: false,
  thread: null,
};

const FINDING: Entry = {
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
  reply: {
    kind: "fix",
    body: "Read the cache once",
    repliedAt: "2026-12-04T09:10:00.000Z",
    post: POSTED,
  },
};

const HUMAN: Entry = {
  id: "human-1",
  kind: "screen",
  body: "Rename the button",
  github: null,
  finding: null,
  reply: null,
};

function html(entries: readonly Entry[]): string {
  return renderToStaticMarkup(<RequestContent entries={entries} />);
}

function textOf(markup: string): string {
  return markup.replaceAll(/<[^>]*>/g, "");
}

describe("RequestContent", () => {
  test("sums up the findings once above the list", () => {
    expect(textOf(html([FINDING, { ...FINDING, id: "finding-2" }]))).toContain(
      "レビューの指摘2件すべて修正済み",
    );
  });

  test("does not show the reply to a finding before its row is opened", () => {
    expect(textOf(html([FINDING]))).not.toContain("Read the cache once");
  });

  test("shows that a reply was held while the row is closed", () => {
    const held: Entry = {
      ...FINDING,
      reply: FINDING.reply && {
        ...FINDING.reply,
        post: { ...POSTED, state: "held", reason: "leak_found", url: null },
      },
    };

    expect(textOf(html([held]))).toContain("GitHub への返信を止めました");
  });

  test("shows no box for the request when it holds findings only", () => {
    expect(textOf(html([FINDING]))).not.toContain("依頼の内容");
  });

  test("keeps the request of a person in the box", () => {
    expect(textOf(html([HUMAN]))).toContain("依頼の内容Rename the button");
  });

  test("puts the findings under the request of a person", () => {
    expect(textOf(html([FINDING, HUMAN]))).toMatch(
      /Rename the button[\s\S]*レビューの指摘1件/,
    );
  });

  test("shows a finding that has no reply as a row that cannot be pressed", () => {
    expect(html([{ ...FINDING, reply: null }])).not.toContain("<button");
  });
});
