import { describe, expect, test } from "bun:test";

import {
  REVIEW_CONTINUE_PROMPT,
  REVIEW_EXECUTE_CONTINUE_PROMPT,
  REVIEW_EXECUTE_PROMPT,
  reviewPrompt,
  reviewReportPrompt,
  triagePrompt,
} from "@/server/application/run-work-item-review-prompts";

const HEAD = "a".repeat(40);

function task(
  overrides: Partial<Parameters<typeof reviewPrompt>[0]> = {},
  nonce = "n1",
): string {
  return reviewPrompt(
    {
      item: { title: "acme/blog#31 のレビュー: 検索を足す" },
      pullRequestNumber: 31,
      headSha: HEAD,
      mode: "read_only",
      ...overrides,
    },
    () => nonce,
  );
}

function report(
  overrides: Partial<Parameters<typeof reviewReportPrompt>[0]> = {},
  nonce = "n1",
): string {
  return reviewReportPrompt(
    {
      retry: false,
      mode: "read_only",
      executed: false,
      stopReason: null,
      ...overrides,
    },
    () => nonce,
  );
}

describe("reviewPrompt", () => {
  test("names the pull request to review", () => {
    expect(task()).toContain("PR #31 のレビューです");
  });

  test("tells the commit that the work tree holds", () => {
    expect(task()).toContain(HEAD);
  });

  test("fences the title as data that cannot close its own fence", () => {
    expect(task()).toContain(
      "<work-item-title-n1>\nacme/blog#31 のレビュー: 検索を足す\n</work-item-title-n1>",
    );
  });

  test("picks another nonce when the title carries the first one", () => {
    const nonces = ["n1", "n2"];

    expect(
      reviewPrompt(
        {
          item: { title: "contains n1" },
          pullRequestNumber: 31,
          headSha: HEAD,
          mode: "read_only",
        },
        () => nonces.shift() ?? "n3",
      ),
    ).toContain("</work-item-title-n2>");
  });

  test("tells that nothing is written to GitHub", () => {
    expect(task()).toContain("GitHub には何も書きません");
  });

  test("tells where to read the pull request from", () => {
    expect(task()).toContain("mcp__afk-github__get_pull_request_diff");
  });

  test("tells a read-only review that the code is not run", () => {
    expect(task({ mode: "read_only" })).toContain(
      "この PR のコードは動かしません",
    );
  });

  test("tells a review that may run the code that it is asked first", () => {
    expect(task({ mode: "executing" })).toContain(
      "コードを動かして確かめてよいかを、先に尋ねます",
    );
  });

  test("does not tell a review that may run the code that it must not", () => {
    expect(task({ mode: "executing" })).not.toContain(
      "この PR のコードは動かしません",
    );
  });
});

describe("the prompts that continue", () => {
  test.each([
    ["the read", REVIEW_CONTINUE_PROMPT],
    ["the run of the code", REVIEW_EXECUTE_CONTINUE_PROMPT],
  ])("forbid commits and pushes (%s)", (_name, prompt) => {
    expect(prompt).toContain("コミットも push もしないでください");
  });

  test("the run of the code forbids sending secrets out", () => {
    expect(REVIEW_EXECUTE_PROMPT).toContain(
      "外のサービスに、秘密の値や認証情報を送らないでください",
    );
  });
});

describe("triagePrompt", () => {
  test("asks to answer false when in doubt", () => {
    expect(triagePrompt(false)).toContain("迷うときは false");
  });

  test("tells a retry that the last answer had the wrong shape", () => {
    expect(triagePrompt(true)).toContain(
      "前の答えは、決まった形ではありませんでした",
    );
  });

  test("does not say so for the first ask", () => {
    expect(triagePrompt(false)).not.toContain("前の答え");
  });
});

describe("reviewReportPrompt", () => {
  test("tells a report of a run of the code to write what it found", () => {
    expect(report({ mode: "executing", executed: true })).toContain(
      "動かして分かったことを、書いてください",
    );
  });

  test("tells a read-only review that the code was not run", () => {
    expect(report({ mode: "read_only" })).toContain(
      "コードは、動かしていません",
    );
  });

  test("does not ask a read-only review to write a critical finding about the code", () => {
    expect(report({ mode: "read_only" })).not.toContain(
      "critical の指摘として",
    );
  });

  test("asks a review that declined to run the code to say so and to write a critical finding", () => {
    expect(
      report({ mode: "executing", executed: false, stopReason: "A script." }),
    ).toContain("重さが critical の指摘として、1件書いてください");
  });

  test("fences the reason why the code was not run", () => {
    expect(
      report({ mode: "executing", executed: false, stopReason: "A script." }),
    ).toContain("<review-stop-reason-n1>\nA script.\n</review-stop-reason-n1>");
  });

  test("writes no fence without a reason", () => {
    expect(report()).not.toContain("review-stop-reason");
  });

  test("tells a retry that the last answer had the wrong shape", () => {
    expect(report({ retry: true })).toContain(
      "前の答えは、決まった形ではありませんでした",
    );
  });

  test("states the limits of the fields", () => {
    expect(report()).toContain("20 件までの");
  });
});
