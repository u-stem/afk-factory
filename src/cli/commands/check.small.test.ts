import { describe, expect, test } from "bun:test";

import { cli, json, product, type Route } from "@/cli/fakes.test-support";

const STORE = product({ id: "p-store", name: "ストア" });
const BLOG = product({ id: "p-blog", name: "Blog" });

const READY = { items: [], agent: "judged", ready: true };

function routes(
  answer: Response = json(READY),
  products = [STORE, BLOG],
): Record<string, Route> {
  return {
    "GET /api/products": json({ items: products }),
    "POST /api/work-items/readiness": answer,
  };
}

const BODY = {
  title: "ログインを直す",
  kind: "feature",
  description: "",
  productId: null,
  repository: null,
};

const MISSING = {
  items: [
    { kind: "product", blocker: "no_product" },
    { kind: "description", text: "完了の条件を書いてください" },
  ],
  agent: "judged",
  ready: false,
};

describe("afktory check", () => {
  test("says that nothing is missing and exits with 0", async () => {
    const result = await cli(["check", "ログインを直す"], routes());

    expect([result.code, result.stdout]).toEqual([
      0,
      "足りないものはありません。\n",
    ]);
  });

  test("sends the fields of the item to the check and adds nothing", async () => {
    const result = await cli(["check", "ログインを直す"], routes());

    expect(result.calls.map((call) => `${call.method} ${call.path}`)).toEqual([
      "GET /api/products",
      "POST /api/work-items/readiness",
    ]);
  });

  test("sends the same body as adding, without the entry and the hold", async () => {
    const result = await cli(["check", "ログインを直す"], routes());

    expect(result.calls.find((call) => call.method === "POST")?.body).toEqual(
      BODY,
    );
  });

  test("joins words that are not quoted into one title", async () => {
    const result = await cli(["check", "ログインを", "直す"], routes());

    expect(result.calls.find((call) => call.method === "POST")?.body).toEqual({
      ...BODY,
      title: "ログインを 直す",
    });
  });

  test.each([
    ["the API name", "bug", "bug"],
    ["the name on the screen", "改善", "chore"],
  ])("takes the kind by %s", async (_case, text, kind) => {
    const result = await cli(["check", "t", "--kind", text], routes());

    expect(
      result.calls.find((call) => call.method === "POST")?.body,
    ).toMatchObject({ kind });
  });

  test("takes the description from the option", async () => {
    const result = await cli(
      ["check", "t", "--description", "詳しく"],
      routes(),
    );

    expect(
      result.calls.find((call) => call.method === "POST")?.body,
    ).toMatchObject({ description: "詳しく" });
  });

  test("takes the product by name and the repository", async () => {
    const result = await cli(
      ["check", "t", "--product", "blog", "--repo", "acme/blog-web"],
      routes(),
    );

    expect(
      result.calls.find((call) => call.method === "POST")?.body,
    ).toMatchObject({ productId: "p-blog", repository: "acme/blog-web" });
  });

  test("picks the only product when none is given, and says so on the standard error", async () => {
    const result = await cli(["check", "t"], routes(json(READY), [STORE]));

    expect(result.stderr).toBe(
      "プロダクト: ストア（プロダクトが1つだけなので選びました）\n",
    );
  });

  test("leaves the product undecided with --no-product", async () => {
    const result = await cli(
      ["check", "t", "--no-product"],
      routes(json(READY), [STORE]),
    );

    expect(
      result.calls.find((call) => call.method === "POST")?.body,
    ).toMatchObject({ productId: null });
  });

  describe("when something is missing", () => {
    test("lists what is missing with the texts of the screen and exits with 1", async () => {
      const result = await cli(["check", "t"], routes(json(MISSING)));

      expect([result.code, result.stdout]).toEqual([
        1,
        [
          "足りないものがあります。",
          "- プロダクトを選んでください",
          "- 完了の条件を書いてください",
          "",
        ].join("\n"),
      ]);
    });

    test("writes nothing to the standard error besides the notes of the arguments", async () => {
      const result = await cli(["check", "t"], routes(json(MISSING)));

      expect(result.stderr).toBe("");
    });

    test("strips the control characters of the text that the agent wrote", async () => {
      const answer = {
        items: [{ kind: "description", text: "\u001b[31m赤く\u001b[0m書く" }],
        agent: "judged",
        ready: false,
      };

      const result = await cli(["check", "t"], routes(json(answer)));

      expect(result.stdout).not.toContain("\u001b");
    });

    test("keeps the text that the agent wrote on one line", async () => {
      const answer = {
        items: [{ kind: "description", text: "一行目\n- 偽の項目" }],
        agent: "judged",
        ready: false,
      };

      const result = await cli(["check", "t"], routes(json(answer)));

      expect(
        result.stdout.split("\n").filter((line) => line.startsWith("- ")),
      ).toHaveLength(1);
    });
  });

  describe("on a terminal", () => {
    const TERMINAL = {
      outIsTty: true,
      errIsTty: true,
      env: { NO_COLOR: "1" },
    };

    test("puts a check before the sentence that nothing is missing", async () => {
      const result = await cli(["check", "t"], routes(), TERMINAL);

      expect(result.stdout).toBe("✓ 足りないものはありません。\n");
    });

    test("puts a bang before each thing that is missing", async () => {
      const result = await cli(["check", "t"], routes(json(MISSING)), TERMINAL);

      expect(result.stdout).toBe(
        [
          "足りないものがあります。",
          "! プロダクトを選んでください",
          "! 完了の条件を書いてください",
          "",
        ].join("\n"),
      );
    });

    test("puts a bang before the note that the agent did not judge", async () => {
      const answer = { items: [], agent: "usage_limited", ready: false };

      const result = await cli(["check", "t"], routes(json(answer)), TERMINAL);

      expect(result.stdout.split("\n")[1]).toBe(
        "! 利用の上限に達しているので、説明の足りない点は確認していません。",
      );
    });
  });

  describe("when the agent gave no judgement", () => {
    test("says that the text was not checked and exits with 1 even when nothing is listed", async () => {
      const answer = { items: [], agent: "usage_limited", ready: false };

      const result = await cli(["check", "t"], routes(json(answer)));

      expect([result.code, result.stdout]).toEqual([
        1,
        [
          "ファクトリーが決められる足りないものは見つかりませんでした。",
          "利用の上限に達しているので、説明の足りない点は確認していません。",
          "",
        ].join("\n"),
      ]);
    });

    test("tells that the check is stopped for an update and exits with 1 when held", async () => {
      const answer = { items: [], agent: "held", ready: false };

      const result = await cli(["check", "t"], routes(json(answer)));

      expect([result.code, result.stdout]).toEqual([
        1,
        [
          "ファクトリーが決められる足りないものは見つかりませんでした。",
          "更新の準備のため、エージェントによる確認を止めています。少ししてから、もう一度確認してください。",
          "",
        ].join("\n"),
      ]);
    });

    test("lists what the factory found before the note", async () => {
      const answer = {
        items: [{ kind: "repository", blocker: "no_repository" }],
        agent: "not_logged_in",
        ready: false,
      };

      const result = await cli(["check", "t"], routes(json(answer)));

      expect(result.stdout).toBe(
        [
          "足りないものがあります。",
          "- プロダクトにリポジトリがありません",
          "Claude にログインしていないので、説明の足りない点は確認していません。",
          "",
        ].join("\n"),
      );
    });
  });

  describe("with --json", () => {
    test("writes the answer as it is and exits with 0 when ready", async () => {
      const result = await cli(["check", "t", "--json"], routes());

      expect([result.code, JSON.parse(result.stdout)]).toEqual([0, READY]);
    });

    test("still writes the answer when something is missing, and exits with 1", async () => {
      const result = await cli(["check", "t", "--json"], routes(json(MISSING)));

      expect([result.code, JSON.parse(result.stdout)]).toEqual([1, MISSING]);
    });

    test("does not write the note of a product that was picked", async () => {
      const result = await cli(
        ["check", "t", "--json"],
        routes(json(READY), [STORE]),
      );

      expect(result.stderr).toBe("");
    });
  });

  describe("when the server refuses", () => {
    test("shows the errors of the rules of adding and exits with 1", async () => {
      const result = await cli(
        ["check", "t"],
        routes(json({ errors: [{ field: "title", code: "required" }] }, 400)),
      );

      expect([result.code, result.stderr]).toEqual([
        1,
        expect.stringContaining("入力に誤りがあります。"),
      ]);
    });

    test("says that another check runs and exits with 1", async () => {
      const result = await cli(
        ["check", "t"],
        routes(
          json({ error: "Conflict", reason: "readiness_in_progress" }, 409),
        ),
      );

      expect([result.code, result.stderr]).toEqual([
        1,
        expect.stringContaining("ほかの確認が実行中です。"),
      ]);
    });

    test("writes nothing to the standard output", async () => {
      const result = await cli(
        ["check", "t"],
        routes(
          json({ error: "Conflict", reason: "readiness_in_progress" }, 409),
        ),
      );

      expect(result.stdout).toBe("");
    });
  });

  describe("the arguments", () => {
    test("needs a title", async () => {
      const result = await cli(["check"], routes());

      expect(result.code).toBe(2);
    });

    test("does not take --hold, which only adding has", async () => {
      const result = await cli(["check", "t", "--hold"], routes());

      expect(result.code).toBe(2);
    });

    test("does not take --edit, which only adding has", async () => {
      const result = await cli(["check", "t", "--edit"], routes());

      expect(result.code).toBe(2);
    });

    test("does not take --product with --no-product", async () => {
      const result = await cli(
        ["check", "t", "--product", "blog", "--no-product"],
        routes(),
      );

      expect(result.code).toBe(2);
    });

    test("does not call the server for a kind that does not exist", async () => {
      const result = await cli(["check", "t", "--kind", "nope"], routes());

      expect([result.code, result.calls]).toEqual([2, []]);
    });
  });
});

// 標準出力と標準エラーが端末のとき、答えを待つ間の1行を、標準エラーに描く。
describe("afktory check while it waits for the answer", () => {
  // 答えを待つ間に、2秒たって、タイマーが1回動いたことにする。
  async function waiting(answer: Response) {
    const ticks: (() => void)[] = [];
    let time = 0;
    const err: string[] = [];
    const result = await cli(
      ["check", "ログインを直す"],
      {
        "GET /api/products": json({ items: [STORE] }),
        "POST /api/work-items/readiness": () => {
          time = 2000;
          for (const tick of ticks) tick();
          return answer;
        },
      },
      {
        outIsTty: true,
        errIsTty: true,
        columns: 80,
        env: { NO_COLOR: "1" },
        clock: {
          now: () => time,
          every: (_ms, tick) => {
            ticks.push(tick);
            return () => {};
          },
        },
        err: (text) => err.push(text),
      },
    );
    return { ...result, err: err.join("") };
  }

  test("draws the waiting line with the time on the error output", async () => {
    const result = await waiting(json(READY));

    expect(result.err).toContain("⠴ 足りないものを確認しています  2秒");
  });

  test("erases the line and brings the cursor back before the result", async () => {
    const result = await waiting(json(READY));

    expect(result.err).toContain("\r\u001b[2K\u001b[?25hプロダクト:");
  });

  test("writes only the result on the standard output", async () => {
    const result = await waiting(json(READY));

    expect(result.stdout).toBe("✓ 足りないものはありません。\n");
  });

  test("writes a line when the wait starts and a line when the result comes without motion", async () => {
    const result = await cli(["check", "t"], routes(), {
      outIsTty: true,
      errIsTty: true,
      env: { NO_COLOR: "1", AFK_FACTORY_NO_MOTION: "1" },
    });

    expect(result.stdout).toBe(
      "› 足りないものを確認しています\n✓ 足りないものはありません。\n",
    );
  });

  test("makes no line for the wait with --json, so that the output is only JSON", async () => {
    const result = await cli(["check", "t", "--json"], routes(), {
      outIsTty: true,
      errIsTty: true,
      env: { NO_COLOR: "1", AFK_FACTORY_NO_MOTION: "1" },
    });

    expect(JSON.parse(result.stdout)).toEqual(READY);
  });

  test("writes nothing about the wait in a pipe", async () => {
    const result = await cli(["check", "t"], routes());

    expect(result.stdout).toBe("足りないものはありません。\n");
  });

  test("erases the line before it fails", async () => {
    const result = await waiting(json({ error: "x" }, 500));

    expect([result.code, result.err.includes("\u001b[?25h")]).toEqual([
      1,
      true,
    ]);
  });
});
