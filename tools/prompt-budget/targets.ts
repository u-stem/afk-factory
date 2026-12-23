import { factoryLength } from "./measure";
import { PROMPT_TARGETS, type PromptSamples } from "./prompt-targets";
import type { Sample } from "./sample";
import { readStageFile, STAGE_FILES } from "./stage-files";
import { TEXT_TARGETS } from "./text-targets";

// 見本から文を作って測る対象。本体の Markdown は、見本を使わず、そのまま測る。
const SAMPLED_TARGETS = { ...PROMPT_TARGETS, ...TEXT_TARGETS } as const;

/** 測る対象の名前。頼みを作る関数の名前か、本体の Markdown のパスである。 */
export type TargetName =
  keyof typeof SAMPLED_TARGETS | (typeof STAGE_FILES)[number];

/** 測った結果。名前と文字数の組である。 */
export type Lengths = ReadonlyMap<string, number>;

// 最も長い組み合わせの文字数。
function longestLength(samples: PromptSamples, sample: Sample): number {
  let longest = 0;
  // 組み合わせの多くは同じ文になる。同じ文を測り直さない。
  for (const text of new Set(samples(sample))) {
    longest = Math.max(longest, factoryLength(text, sample));
  }
  return longest;
}

/**
 * 見本から文を作る対象の、ファクトリーが書いた分の文字数を測る。
 *
 * @param sample 見本。長さの違う見本を渡しても、結果は変わらない。
 */
export function measureSampled(sample: Sample): Lengths {
  return new Map(
    Object.entries<PromptSamples>(SAMPLED_TARGETS).map(([name, samples]) => [
      name,
      longestLength(samples, sample),
    ]),
  );
}

/**
 * 本体の Markdown の文字数を測る。理由のコメントを除いた後の文を数える。
 */
export async function measureStageFiles(): Promise<Lengths> {
  return new Map(
    await Promise.all(
      STAGE_FILES.map(
        async (path) =>
          [path, Array.from(await readStageFile(path)).length] as const,
      ),
    ),
  );
}
