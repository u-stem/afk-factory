/**
 * 渡された木のコードで、指示文を作るか、報告を読む子。`arm.ts` が起こす。
 *
 * 1つのプロセスでは、同じ `@/` の下に2つのコミットのコードを読み込めないので、木ごとに別の子にする。
 * 引数は木の直下で、頼みは標準入力の JSON、答えは標準出力の JSON である。
 */

import { join } from "node:path";

import { z } from "zod";

import type {
  preReviewPrompt,
  preReviewReportPrompt,
} from "@/server/application/run-work-item-pre-review-prompts";
import type { MethodFile } from "@/server/domain/stage-methods";
import type { REVIEW_REPORT_FORMAT } from "@/server/infrastructure/review-report";

import { armRequestSchema } from "./arm-messages";

const isFunction = (value: unknown) => typeof value === "function";

const promptsModule = z.object({
  preReviewPrompt: z.custom<typeof preReviewPrompt>(isFunction),
  preReviewReportPrompt: z.custom<typeof preReviewReportPrompt>(isFunction),
});

const reportModule = z.object({
  REVIEW_REPORT_FORMAT: z.object({
    parse: z.custom<typeof REVIEW_REPORT_FORMAT.parse>(isFunction),
  }),
});

// 手法のファイルを持たないコミットの頼みは、渡しても使わない。
const stageModule = z.object({
  FACTORY_STAGE: z.object({
    methods: z
      .array(z.object({ name: z.string(), content: z.string() }))
      .default([]),
  }),
});

const [tree = ""] = Bun.argv.slice(2);
const request = armRequestSchema.parse(await Bun.stdin.json());

// 本体のファイルを読むコードがない木では、手法のファイルもない。
async function methodsOfTree(): Promise<readonly MethodFile[]> {
  const path = join(tree, "src/server/infrastructure/agent/extension-files.ts");
  if (!(await Bun.file(path).exists())) return [];
  return stageModule.parse(await import(path)).FACTORY_STAGE.methods;
}

async function answer(): Promise<unknown> {
  if (request.kind === "report") {
    const { REVIEW_REPORT_FORMAT: format } = reportModule.parse(
      await import(join(tree, "src/server/infrastructure/review-report.ts")),
    );
    // 事実の値は、本番の `src/server/application/run-work-item-pre-review.ts` の `review` と同じにする。
    const report = format.parse(request.value, {
      headSha: request.headSha,
      mode: "read_only",
      executed: false,
      ranCommand: false,
      stopReason: null,
      ciFailed: false,
      aspects: ["acceptance", "impact"],
    });
    return { findings: report?.findings ?? null };
  }
  const prompts = promptsModule.parse(
    await import(
      join(tree, "src/server/application/run-work-item-pre-review-prompts.ts")
    ),
  );
  const methods = await methodsOfTree();
  const { verifiedChecks, nonce } = request;
  return {
    reviews: request.reviews.map(
      ({ title, description, patchPath, headSha }) => {
        // 区切りの値は、呼ぶたびに違う値を返す決まりなので、数を付ける。
        let count = 0;
        return prompts.preReviewPrompt(
          {
            item: { title, description },
            patchPath,
            headSha,
            verifiedChecks,
            // 変えたファイルを知らないので、いつも見る観点だけで比べる。
            aspects: ["acceptance", "impact"],
            methods,
          },
          () => `${nonce}-${count++}`,
        );
      },
    ),
    // 受け入れ条件は渡さず、検証の名前は渡す。答えは、文の中の JSON で書かせる。
    reports: [false, true].map((retry) =>
      prompts.preReviewReportPrompt(retry, false, true, "text"),
    ),
  };
}

console.log(JSON.stringify(await answer()));
