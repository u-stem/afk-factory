import type { RepoConfig } from "@/server/application/ports/repo-config";
import {
  type PinnedExtension,
  RunFailure,
} from "@/server/application/run-work-item-context";
import type { RunFlow } from "@/server/application/run-work-item-flow";
import { codexGapsOf } from "@/server/domain/codex-gap";
import { placeKindOf } from "@/server/domain/config-rules";
import type {
  ProductStageExtensions,
  StageExtensions,
} from "@/server/domain/extension";
import {
  boundIssues,
  type ExtensionIssue,
  extensionIssueText,
} from "@/server/domain/extension-issue";
import { SHORT_SHA_LENGTH } from "@/server/domain/short-sha";

// 拡張リポジトリの読み出しが、決めたコミットで失敗した理由の文。
function productIssuesText(
  extension: PinnedExtension,
  issues: readonly ExtensionIssue[],
): string {
  const bounded = boundIssues(issues);
  const more = bounded.omitted > 0 ? [`and ${bounded.omitted} more`] : [];
  return `the product extension ${extension.repository} at ${extension.sha.slice(0, SHORT_SHA_LENGTH)} is invalid: ${[...bounded.items.map(extensionIssueText), ...more].join("; ")}. Fix the extension repository, then retry`;
}

// 段を決めたコミットから読む。コミットを読めなければ、拡張なしで走らせず、実行を失敗にする。
// 利用者に見せる文には、git の出力とホストのパスを入れない。詳細はログに残す。
async function readStage<T>(
  flow: RunFlow,
  target: {
    readonly stage: "product" | "repository";
    /** 利用者に見せる文での呼び方。 */
    readonly subject: string;
    readonly sha: string;
  },
  read: () => Promise<T>,
): Promise<T> {
  try {
    return await read();
  } catch (error) {
    // 止めた後の失敗は、止めた側が書く。
    flow.stop.check();
    const short = target.sha.slice(0, SHORT_SHA_LENGTH);
    flow.deps.logError(
      `Failed to read the ${target.stage} extension of run ${flow.run.id} (${target.subject} at ${short}):`,
      error,
    );
    throw new RunFailure(
      "setup_failed",
      `could not read ${target.subject} at ${short}, so the run was not started`,
    );
  }
}

/** 拡張を読む元。`configSha` は設定を読んだコミット、`extension` は結んだ拡張リポジトリ。 */
type StageSource = {
  readonly configSha: string;
  readonly extension: PinnedExtension | null;
};

/**
 * 本体に重ねる、リポジトリの拡張とプロダクトの拡張を、決めたコミットから読む。
 *
 * プロダクトの拡張は、読めない部品を捨てずに、壊れていれば実行を止める。
 *
 * @param flow 実行の流れ。
 * @param source 拡張を読む元。
 * @returns 読んだ段。拡張リポジトリを結んでいなければ、`product` は null。
 * @throws {RunFailure} 読めないか、プロダクトの拡張が壊れているとき。
 */
export async function readAddedStages(
  flow: RunFlow,
  { configSha, extension }: StageSource,
): Promise<{
  readonly repository: StageExtensions;
  readonly product: ProductStageExtensions | null;
}> {
  const { deps, run } = flow;
  const repository = await readStage(
    flow,
    {
      stage: "repository",
      subject: `the extension of the repository ${run.repository}`,
      sha: configSha,
    },
    () => deps.readRepositoryStage(deps.git, run.repository, configSha),
  );
  if (extension === null) return { repository, product: null };
  const product = await readStage(
    flow,
    {
      stage: "product",
      subject: `the product extension ${extension.repository}`,
      sha: extension.sha,
    },
    () => deps.readProductStage(deps.git, extension.repository, extension.sha),
  );
  if (!product.ok) {
    flow.stop.check();
    throw new RunFailure(
      "extension_mismatch",
      productIssuesText(extension, product.issues),
    );
  }
  return { repository, product: product.stage };
}

/**
 * このリポジトリのコマンドと拡張を使う作業に、Codex には渡せないものがあるかを答える。
 *
 * 準備の途中で、場所を開く前に決めるために使う。場所だけで決まれば、拡張は読まない。
 *
 * @param flow 実行の流れ。
 * @param source 拡張を読む元と、同じコミットの設定。
 * @returns 渡せないものがあれば true。
 */
export async function lacksForCodex(
  flow: RunFlow,
  source: StageSource & { readonly config: RepoConfig | null },
): Promise<boolean> {
  const place = placeKindOf(source.config);
  if (codexGapsOf(place, []).length > 0) return true;
  const { repository, product } = await readAddedStages(flow, source);
  flow.stop.check();
  return (
    codexGapsOf(place, [repository, ...(product === null ? [] : [product])])
      .length > 0
  );
}
