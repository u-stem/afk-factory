import {
  stripControlCharacters,
  truncateText,
} from "@/server/domain/untrusted-text";
import {
  flowOf,
  type WorkItemKind,
  type WorkItemStatus,
} from "@/server/domain/work-item";

/**
 * 確認待ち(`reported`)の調査の数の上限。
 *
 * 達したら、新しい調査には着手しない。ほかの種別の着手には効かない。
 * 設定にはしない。人が結果を読まないまま、調査だけが積み上がらないようにする歯止めで、MCP の入口から変えられないようにするため。
 */
export const INVESTIGATION_REPORTED_LIMIT = 5;

/**
 * 調査報告の、欄ごとの長さの上限(コードポイントの数)と、件数の上限。
 *
 * 報告の枠(概要と調べた範囲、結論と確信度と確かめていないことと次の一手、調査内容)は、ファクトリーが決める。エージェントは、欄を埋める。
 * 長さと件数が上限を超えても、受け付けずに断らず、上限まで切る。調べた作業を、長さのために無駄にしないため。
 * `total` は、全部の欄を合わせた上限である。概要、結論、確信度の理由、調べた範囲、確かめていないこと、次の一手を先に取り、残りに収まらない調査内容の件を、後ろからまるごと落とす。
 * `unstructured` は、決まった形の報告が得られず、平文を結論に入れたときの、結論の上限である。形のある報告の結論の上限(`conclusion`)は、ここには効かない。
 */
export const INVESTIGATION_REPORT_LIMITS = {
  overview: 400,
  conclusion: 600,
  confidenceReason: 200,
  findings: 8,
  findingTitle: 80,
  findingBody: 3000,
  references: 10,
  reference: 200,
  scope: 8,
  scopeItem: 300,
  unverified: 8,
  unverifiedItem: 300,
  nextSteps: 5,
  nextStep: 300,
  total: 20_000,
  unstructured: 8000,
} as const;

/** 報告の確信度。結論をどこまで確かめたかを、3つの段で表す。 */
export type InvestigationConfidence = "high" | "medium" | "low";

/** 調査報告の調査内容の1件。 */
type InvestigationFinding = {
  /** 短い見出し。 */
  readonly title: string;
  /** 本文。Markdown を使ってよい。 */
  readonly body: string;
  /** 読んだファイルなど(`src/foo/bar.ts:42`)。1件が1行。 */
  readonly references: readonly string[];
};

/**
 * 調査報告。エージェントが欄を埋め、ファクトリーが枠を決める。
 *
 * 3つの章の順に読む。
 * - 概要: 何を聞かれ、何を調べたか(`overview`)。調べた範囲(`scope`)を添える
 * - 結論: 答え(`conclusion`)と確信度。確かめていないこと(`unverified`)と次の一手(`nextSteps`)を添える
 * - 調査内容: 結論を支える、調べて分かったこと(`findings`)
 *
 * `unstructured` が真なら、決まった形の報告が得られず、エージェントの平文を `conclusion` に入れた報告で、ほかの欄は空である。概要と確信度は持たない(null)。
 * 画面と CLI は、その `conclusion` を、結論ではなく本文として出す。
 */
export type InvestigationReport = {
  /** 何を聞かれ、何を調べたか。1段落。答えは書かない。エージェントが書かなかったときと、`unstructured` の報告は持たない(null)。 */
  readonly overview: string | null;
  readonly conclusion: string;
  /** 結論の確信度。エージェントが書かなかったときと、`unstructured` の報告は持たない(null)。 */
  readonly confidence: InvestigationConfidence | null;
  /** 確信度の理由。1行の文。エージェントが書かなかったときと、`confidence` がないときは持たない(null)。 */
  readonly confidenceReason: string | null;
  readonly findings: readonly InvestigationFinding[];
  /** 調べた範囲。エージェントが実際に読んだものと、動かしたもの。 */
  readonly scope: readonly string[];
  /** 確かめていないこと。 */
  readonly unverified: readonly string[];
  /** 次の一手。 */
  readonly nextSteps: readonly string[];
  readonly unstructured: boolean;
  /** 長さか件数の上限で、エージェントが書いた分の一部を省いたか。画面と CLI が、省いたことを1行で伝える。 */
  readonly truncated: boolean;
};

/**
 * エージェントが埋めた欄。形(文字列と並び)は確かめてあり、長さと件数はまだ見ていない。
 *
 * 概要、確信度、確信度の理由は、なくてもよい(頼む文では必須と伝えるが、欠けても報告を捨てない)。結論だけが、なくてはならない。
 */
export type InvestigationReportDraft = {
  readonly overview?: string | null | undefined;
  readonly conclusion: string;
  readonly confidence?: InvestigationConfidence | null | undefined;
  readonly confidenceReason?: string | null | undefined;
  readonly findings: readonly {
    readonly title: string;
    readonly body: string;
    readonly references: readonly string[];
  }[];
  readonly scope: readonly string[];
  readonly unverified: readonly string[];
  readonly nextSteps: readonly string[];
};

const sizeOfText = (text: string): number => Array.from(text).length;

// 欄を整える間に、省いたものがあったかを覚える。
type Tally = { truncated: boolean };

// 制御文字と見えない書式の文字を除き、前後の空白を除き、決まった長さに切る。切ったら、省いたことを覚える。
// 除くのは、エージェントが書いた文に、端末を操る文字や、並びを偽る向きの文字が混じっていても、画面と端末に届かないため。
// 改行とタブは残す。1行の欄は、`oneLine` が、改行とタブを先に空白にする。
function clip(text: string, max: number, tally: Tally): string {
  const cut = truncateText(stripControlCharacters(text).trim(), max, "start");
  if (cut.truncated) tally.truncated = true;
  return cut.text;
}

// 1行の欄にする。改行と、続く空白は、空白1つにする。
function oneLine(text: string, max: number, tally: Tally): string {
  return clip(text.replaceAll(/\s+/g, " "), max, tally);
}

// 空でない件だけを、件数の上限まで残す。上限を超えた件は落とし、省いたことを覚える。
function capCount<T>(items: readonly T[], count: number, tally: Tally): T[] {
  if (items.length > count) tally.truncated = true;
  return items.slice(0, count);
}

// 文末の「。」と、その後ろの空白だけを除く。文の途中の「。」と、ASCII の「.」には触れない。
// 「.」を除くと、`foo.ts.` のようなパスや、英語の文を傷つけるため。
function withoutFullStop(text: string): string {
  return text.replace(/(?:。\s*)+$/u, "");
}

// 空でない行だけを、件数の上限まで残す。`statements` なら、文末の「。」を除く(言い切りの形にそろえる)。
// 除いて空になった行は落とす。「。」を除いたことは、省いたと数えない。
function lines(
  items: readonly string[],
  count: number,
  max: number,
  tally: Tally,
  statements = false,
): string[] {
  return capCount(
    items
      .map((item) => oneLine(item, max, tally))
      .map((item) => (statements ? withoutFullStop(item) : item))
      .filter((item) => item !== ""),
    count,
    tally,
  );
}

// 並びを、先頭から、合計の残りに収まる件数だけ残す。収まらなくなった件から後ろは、まるごと落とす。
function fit<T>(
  items: readonly T[],
  room: { left: number },
  sizeOf: (item: T) => number,
  tally: Tally,
): T[] {
  const kept: T[] = [];
  for (const item of items) {
    const size = sizeOf(item);
    if (size > room.left) {
      tally.truncated = true;
      break;
    }
    room.left -= size;
    kept.push(item);
  }
  return kept;
}

/**
 * エージェントが埋めた欄を、上限に収めた調査報告にする。
 *
 * 長さの上限を超えた欄は切る。件数の上限を超えた件は落とす。空の調査内容(見出しも本文も空)と、空の行は落とす。
 * 概要は、1段落にする。改行と続く空白は、空白1つにする。
 * 調べた範囲、確かめていないこと、次の一手の各項目は、言い切りの形の1行にそろえる。文末の「。」(と、続く空白)を除く。文の途中の「。」と「.」には触れない。除いて空になった項目は落とす。
 * 概要、結論、確信度の理由は、文なので、「。」を除かない。
 * 全部の欄を合わせた上限(`total`)は、概要、結論、確信度の理由、調べた範囲、確かめていないこと、次の一手を先に取り、残りを調査内容に使う。
 * 調査内容が残りに収まらなければ、収まらなくなった件から後ろを、まるごと落とす。1件を、途中で切らない。
 * 概要と確信度の理由は、あれば落とさない。何を調べたかと、確信度のない結論は、単独で読まれるため。
 * 調べた範囲、確かめていないこと、次の一手は、長い調査内容に押し出されない。報告の読み手が、調べた範囲と、確かめていないことを、見落とさないため。
 * 切ったか、落としたものがあれば、`truncated` を立てる。空の欄を落としたことは、省いたとは数えない。
 * 結論が空なら、報告にならないので undefined を返す。形が合わない答えと同じに扱い、呼ぶ側が頼み直すか、平文に落とす。
 * 概要、確信度、確信度の理由は、なくても報告を捨てない。空か欠けた欄は、持たない(null)ものとして残す。
 * 確信度がなければ、理由だけを残しても読めないので、理由も持たない。
 *
 * @param draft 形を確かめた、エージェントの欄。
 * @returns 上限に収めた報告。結論が空なら undefined。
 */
export function toInvestigationReport(
  draft: InvestigationReportDraft,
): InvestigationReport | undefined {
  const limits = INVESTIGATION_REPORT_LIMITS;
  const tally: Tally = { truncated: false };
  const overview = oneLine(draft.overview ?? "", limits.overview, tally);
  const conclusion = clip(draft.conclusion, limits.conclusion, tally);
  if (conclusion === "") return undefined;
  const confidence = draft.confidence ?? null;
  // 確信度がなければ、理由だけが残っても、何の理由か分からない。
  const confidenceReason =
    confidence === null
      ? ""
      : oneLine(draft.confidenceReason ?? "", limits.confidenceReason, tally);
  const room = {
    left:
      limits.total -
      sizeOfText(overview) -
      sizeOfText(conclusion) -
      sizeOfText(confidenceReason),
  };
  // 調べた範囲、確かめていないこと、次の一手を、調査内容より先に取る。
  const scope = fit(
    lines(draft.scope, limits.scope, limits.scopeItem, tally, true),
    room,
    sizeOfText,
    tally,
  );
  const unverified = fit(
    lines(
      draft.unverified,
      limits.unverified,
      limits.unverifiedItem,
      tally,
      true,
    ),
    room,
    sizeOfText,
    tally,
  );
  const nextSteps = fit(
    lines(draft.nextSteps, limits.nextSteps, limits.nextStep, tally, true),
    room,
    sizeOfText,
    tally,
  );
  const findings = fit(
    capCount(
      draft.findings
        .map((finding) => ({
          title: oneLine(finding.title, limits.findingTitle, tally),
          body: clip(finding.body, limits.findingBody, tally),
          references: lines(
            finding.references,
            limits.references,
            limits.reference,
            tally,
          ),
        }))
        .filter((finding) => finding.title !== "" || finding.body !== ""),
      limits.findings,
      tally,
    ),
    room,
    (finding) =>
      sizeOfText(finding.title) +
      sizeOfText(finding.body) +
      finding.references.reduce((sum, ref) => sum + sizeOfText(ref), 0),
    tally,
  );
  return {
    overview: overview === "" ? null : overview,
    conclusion,
    confidence,
    confidenceReason: confidenceReason === "" ? null : confidenceReason,
    findings,
    scope,
    unverified,
    nextSteps,
    unstructured: false,
    truncated: tally.truncated,
  };
}

/**
 * 決まった形の報告が得られなかったときの、平文の報告にする。
 *
 * 平文のうち、最初の空でないものを、結論に入れる。ほかの欄は空に(確信度は null に)し、`unstructured` を立てる。
 * 呼ぶ側が、使いたい順(報告の起動の平文、調査の起動の最後の文)に並べて渡す。結論の上限(`conclusion`)は効かず、`unstructured` の上限まで残す。
 *
 * @param sources 平文の候補。値のないものは、空と同じに扱う。
 * @returns 平文の報告。どれも空なら undefined。
 */
export function unstructuredInvestigationReport(
  sources: readonly (string | null | undefined)[],
): InvestigationReport | undefined {
  for (const source of sources) {
    const tally: Tally = { truncated: false };
    const text = clip(
      source ?? "",
      INVESTIGATION_REPORT_LIMITS.unstructured,
      tally,
    );
    if (text !== "") {
      return {
        overview: null,
        conclusion: text,
        confidence: null,
        confidenceReason: null,
        findings: [],
        scope: [],
        unverified: [],
        nextSteps: [],
        unstructured: true,
        truncated: tally.truncated,
      };
    }
  }
  return undefined;
}

/** `judgeConfirm` が見る、項目と最新の実行。 */
type ConfirmInput = {
  readonly item: {
    readonly kind: WorkItemKind;
    readonly status: WorkItemStatus;
  };
  /** 最新の実行。実行がなければ undefined。 */
  readonly latestRun:
    | {
        readonly id: string;
        readonly result: string;
        readonly report: InvestigationReport | null;
        readonly prNumber: number | null;
      }
    | undefined;
};

/**
 * 確認待ちの調査を、今、完了にしてよいなら、完了にする実行(最新の実行)の ID を返す。
 *
 * 次のすべてを満たすときだけ、完了にしてよい。
 * - 調査の流れの項目で、確認待ちである
 * - 最新の実行が成功で、調査報告を持ち、PR を持たない
 *
 * 画面が「完了にする」を出すかと、画面が送る実行の ID に使う。
 *
 * @param input 項目の種別と状態、最新の実行。
 * @returns 実行の ID。完了にしてよくなければ undefined。
 */
export function confirmableRunId(input: ConfirmInput): string | undefined {
  const { item, latestRun } = input;
  if (
    flowOf(item.kind) !== "investigation" ||
    item.status !== "reported" ||
    latestRun === undefined ||
    latestRun.result !== "succeeded" ||
    latestRun.report === null ||
    latestRun.prNumber !== null
  ) {
    return undefined;
  }
  return latestRun.id;
}

/**
 * 確認待ちの調査を、人が見た実行のまま、完了にしてよいかを答える。
 *
 * 完了にしてよい条件は `confirmableRunId`。満たさなければ `not_confirmable`。
 * 満たしたうえで、人が見た実行が最新の実行と違えば `run_changed`。
 * やり直した後の新しい結果を、古い画面が、読まないまま完了にしないため。
 *
 * @param input 項目の種別と状態、最新の実行、人が見た実行の ID。
 * @returns 完了にしてよければ、完了にする実行の ID。よくなければ理由。
 */
export function judgeConfirm(
  input: ConfirmInput & { readonly seenRunId: string },
):
  | { readonly ok: true; readonly runId: string }
  | { readonly ok: false; readonly reason: "not_confirmable" | "run_changed" } {
  const runId = confirmableRunId(input);
  if (runId === undefined) return { ok: false, reason: "not_confirmable" };
  if (runId !== input.seenRunId) return { ok: false, reason: "run_changed" };
  return { ok: true, runId };
}
