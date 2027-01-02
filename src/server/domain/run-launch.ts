import { isAgentModelAlias, isModelOfAlias } from "@/server/domain/agent-model";
import { isOneOf } from "@/server/domain/is-one-of";
import type { CallTotal } from "@/server/domain/run-cost";
import type { LaunchLabel } from "@/server/domain/work-log";

/**
 * 実行が、`system/init` まで届いた起動1回の記録。
 *
 * `system/init` の前に終わった起動は、claude の版を知らないので、記録を持たない。
 */
export type RunLaunch = {
  readonly runId: string;
  /** 起動の名前。起動の印(`launchMarkerLine`)に書いたものと同じ。 */
  readonly label: LaunchLabel;
  /** 起動した claude の版。`system/init` が版を知らせなかったときは null。 */
  readonly claudeCodeVersion: string | null;
  /** `system/init` を受けた時刻。 */
  readonly initializedAt: Date;
  /** 起動の鍵。この起動のモデルの呼び出しの記録(`run_api_calls.launch_key`)と結ぶ。null の意味は、`docs/development/database.md` の `run_launches` にある。 */
  readonly telemetryKey: string | null;
  /**
   * ファクトリーが頼んだモデルの別名(`--model`)。頼まなかった起動は null。
   * ファクトリー自身の値で、claude が答えたものではない。別名の一覧(`AGENT_MODEL_ALIASES`)が後で変わっても読めるよう、型は文字列にする。
   */
  readonly requestedModel: string | null;
  /** ファクトリーが頼んだ effort(`--effort`)。頼まなかった起動は null。型を文字列にする理由は `requestedModel` と同じ。 */
  readonly requestedEffort: string | null;
  /** `system/init` の `model`。知らされていないか、名前の形でなかったときは null。別名を渡した起動は、完全な名前になる。 */
  readonly model: string | null;
  /**
   * この起動が実際に呼んだモデルの完全な名前。起動が終わったときに、`result` の `modelUsage` から読んで書く。
   * `result` を受ける前に終わった起動と、`modelUsage` から読めなかった起動(古い claude)は null で、分からないことを表す。
   */
  readonly usedModels: readonly string[] | null;
  /**
   * この起動の、モデルと effort の組ごとの費用(`callTotalsOf`)。起動が終わったときに書く。
   * null は、終わっていないか、まだ書けていないか、集計が後からも埋まらないこと。埋まらないのは、起動の鍵(`telemetryKey`)がなく記録と結べない起動と、保存した値の形が違う起動である。
   * 空の配列は、終わったが、呼び出しの記録が届かなかったこと。
   */
  readonly callTotals: readonly CallTotal[] | null;
};

/**
 * 起動に渡した、道具と MCP サーバーの組。
 *
 * - `work`: 作業の起動の組
 * - `read`: 読むだけの起動の組
 * - `shared`: コードを動かすレビューの組。作業の道具に、足りない読む道具を足したもので、読む起動、答えの起動、動かす起動のすべてに、同じものを渡す(`sharedExpected`)
 * - `none`: 道具も MCP サーバーも渡さず、`--json-schema` で答えさせた起動
 */
const LAUNCH_TOOL_SETS = ["work", "read", "shared", "none"] as const;

/** 起動に渡した道具の組(`LAUNCH_TOOL_SETS`)の1つ。 */
export type LaunchToolSet = (typeof LAUNCH_TOOL_SETS)[number];

/**
 * 保存先から読んだ値が、道具の組かを答える。
 *
 * @param value 確かめる値。
 */
export function isLaunchToolSet(value: unknown): value is LaunchToolSet {
  return isOneOf(LAUNCH_TOOL_SETS, value);
}

/** 起動が続けた(または始めた)セッションと、渡した道具の組。 */
export type LaunchSession = {
  readonly sessionId: string;
  readonly toolSet: LaunchToolSet;
};

/**
 * 続けるセッションの、直前の起動。次の起動が、そのキャッシュを読めるかを決める。
 *
 * キャッシュは、道具の一覧とモデルが同じときだけ読める。
 */
export type PreviousLaunch = Pick<RunLaunch, "requestedModel"> &
  Pick<LaunchSession, "toolSet">;

/**
 * 1つの起動の `used_models` と、1つの実行の `models` が持つ、モデルの名前の数の上限。
 *
 * 名前を出すのは Claude Code で、多くの名前は想定していない。
 * 上限は、壊れた結果や悪意ある結果が、行と出力を膨らませないためだけの歯止めである。
 * 超えた分は、黙って捨てる。
 */
export const MAX_MODEL_NAMES = 16;

/**
 * claude の版として受ける形。
 *
 * 版は CLI が書くが、出力は端末の制御文字や長い文を運べる。
 * そのため、DB と API と端末に出してよい、素直な版の形だけを受ける。
 * 記録するとき(`system/init` を読むとき)と、版で絞る問い合わせを読むときが、同じ形を使う。
 */
export const CLAUDE_CODE_VERSION_PATTERN = /^[0-9A-Za-z.+-]{1,40}$/;

/**
 * claude の版を、重ねずに返す。
 *
 * @param versions 起動した順の版。知らない版は null。
 * @returns 最初に出た順の版。知らない版は含めない。
 */
export function distinctClaudeCodeVersions(
  versions: readonly (string | null)[],
): readonly string[] {
  const distinct = new Set<string>();
  for (const version of versions) {
    if (version !== null) distinct.add(version);
  }
  return [...distinct];
}

/**
 * 実行の起動が使った claude の版を、重ねずに返す。
 *
 * @param launches 起動した順の記録。
 * @returns 最初に使った順の版。版を知らない起動は含めない。
 */
export function claudeCodeVersionsOf(
  launches: readonly RunLaunch[],
): readonly string[] {
  return distinctClaudeCodeVersions(
    launches.map(({ claudeCodeVersion }) => claudeCodeVersion),
  );
}

/**
 * 頼んだモデルと、実際に呼んだモデルが食い違ったかを答える。
 *
 * 食い違いは、頼んだ別名の系統(`isModelOfAlias`)のモデルを、呼んだモデルのどれもが含まないことである。
 * 1つでも系統に入れば食い違いではない。claude が、補助の呼び出しに別のモデルを使うことがあるため。
 * 確かめたとおり、存在しない名前を渡しても失敗せず、既定のモデルで動く。別名は閉じた一覧から選ぶが、一覧に載せた名前の系統が、claude の既定のモデルと違うことは起こりうる。
 *
 * @param launch 起動の記録のうち、頼んだモデルと、呼んだモデル。
 * @returns 食い違えば true、合っていれば false。モデルを頼んでいないとき、呼んだモデルが分からないとき(null か空)、頼んだ別名が今の一覧にないときは、分からないので null。
 */
export function modelMismatchOf(
  launch: Pick<RunLaunch, "requestedModel" | "usedModels">,
): boolean | null {
  const { requestedModel, usedModels } = launch;
  if (!isAgentModelAlias(requestedModel)) return null;
  if (usedModels === null || usedModels.length === 0) return null;
  return !usedModels.some((name) => isModelOfAlias(name, requestedModel));
}

/**
 * 実行の起動が動いたモデルを、重ねずに返す。
 *
 * 起動ごとに、呼んだモデル(`usedModels`)が分かればそれを、分からなければ `system/init` のモデル(`model`)を使う。
 *
 * @param launches 起動した順の記録。
 * @returns 最初に動いた順のモデルの完全な名前。知らない起動は含めない。`MAX_MODEL_NAMES` を超えた分は捨てる。
 */
export function modelsOfLaunches(
  launches: readonly RunLaunch[],
): readonly string[] {
  // 重ね方は、版と同じである(最初に出た順で、知らないものは含めない)。
  const names: (string | null)[] = [];
  for (const launch of launches) {
    if (launch.usedModels !== null && launch.usedModels.length > 0) {
      names.push(...launch.usedModels);
    } else {
      names.push(launch.model);
    }
  }
  return distinctClaudeCodeVersions(names).slice(0, MAX_MODEL_NAMES);
}

/** 起動の、頼んだ effort と、実際に使われた effort の組。 */
export type LaunchEffort = {
  /** ファクトリーが頼んだ effort。頼まなかった起動は null。 */
  readonly requested: string | null;
  /** 実際に使われた effort。分からなければ null。 */
  readonly actual: string | null;
  /** 起動の終わりを待っているか。真なら、実際の値は後で分かりうる。 */
  readonly pending: boolean;
};

/**
 * 1つの実行が返す、effort の組の数の上限。
 *
 * 名前は記録の送り手が書くので、`MAX_MODEL_NAMES` と同じく、出力を膨らませないためだけの歯止めである。超えた分は、黙って捨てる。
 */
export const MAX_LAUNCH_EFFORTS = 16;

/**
 * 実行の起動の、頼んだ effort と実際の effort の組を、重ねずに返す。
 *
 * 実際の値は、起動が終わってから書く集計(`callTotals`)から読む。集計にない値は、推測しない。
 * 同じ値を頼んだ起動のどれかで実際の値が分かれば、分からない組は落とす。分かった値と並べても、伝えることが増えないため。
 *
 * @param launches 起動した順の記録。
 * @param running 実行が動いているか。真なら、集計のない起動を、終わっていないものとみなす。起動の鍵(`telemetryKey`)がなく、集計が後からも埋まらない起動は除く。
 * @returns 起動した順の組。1つの起動の中では、集計の順(費用の高い順)。起動がなければ空で、`MAX_LAUNCH_EFFORTS` を超えた分は捨てる。
 */
export function effortsOfLaunches(
  launches: readonly RunLaunch[],
  running: boolean,
): readonly LaunchEffort[] {
  const efforts = new Map<string, LaunchEffort>();
  for (const launch of launches) {
    for (const effort of effortsOfLaunch(launch, running)) {
      const { requested, actual, pending } = effort;
      efforts.set(JSON.stringify([requested, actual, pending]), effort);
    }
  }
  const distinct = [...efforts.values()];
  const known = new Set(
    distinct.flatMap(({ requested, actual }) =>
      actual === null ? [] : [requested],
    ),
  );
  return distinct
    .filter(({ requested, actual }) => actual !== null || !known.has(requested))
    .slice(0, MAX_LAUNCH_EFFORTS);
}

// 1つの起動の組。実際の値が分からなくても、頼んだ値を伝えるため、1つは返す。
function effortsOfLaunch(
  launch: RunLaunch,
  running: boolean,
): readonly LaunchEffort[] {
  const { requestedEffort: requested, callTotals, telemetryKey } = launch;
  const known = (callTotals ?? []).flatMap(({ effort }) =>
    effort === null ? [] : [{ requested, actual: effort, pending: false }],
  );
  if (known.length > 0) return known;
  // 鍵のない起動は、記録と結べず、終わっても集計が埋まらない。待っていることにすると、終わった後も待ち続けて見える。
  const pending = running && callTotals === null && telemetryKey !== null;
  return [{ requested, actual: null, pending }];
}

/** 起動の記録のうち、頼んだモデルと、動いたモデル。 */
export type LaunchModels = Pick<
  RunLaunch,
  "requestedModel" | "model" | "usedModels"
>;

/**
 * 起動の指示に従ったモデルの名前を返す。
 *
 * 別名を頼んだ起動は、その系統(`isModelOfAlias`)の名前だけを返す。
 * claude は、補助の呼び出しに別のモデルを使うことがあり、`usedModels` では見分けられないためである。
 * 別名を頼んでいない起動は、系統が分からないので、`system/init` のモデル(`model`)を返す。
 * ただし、呼んだモデルが分かっていて、その中に `model` がなければ、何も返さない。`model` は、存在しない名前もそのまま映し、動いた証拠にならないためである。
 *
 * @param launch 起動の記録のうち、頼んだモデルと、動いたモデル。
 * @returns モデルの完全な名前。呼んだモデルが分からない(null か空の)起動は、`model` で決め、別名を頼んだときは、系統に合うときだけ返す。頼んだ別名が今の一覧にないときは、系統が分からないので、何も返さない。
 *   codex のモデルも返さない。一覧に足すのはコードの変更なので、そのときに人が指示を見直せるためである。
 */
export function instructedModelsOf(launch: LaunchModels): readonly string[] {
  const { requestedModel, model, usedModels } = launch;
  const initial = model === null ? [] : [model];
  const called =
    usedModels === null || usedModels.length === 0 ? null : usedModels;
  if (requestedModel === null) {
    return called === null
      ? initial
      : initial.filter((name) => called.includes(name));
  }
  if (!isAgentModelAlias(requestedModel)) return [];
  return (called ?? initial).filter((name) =>
    isModelOfAlias(name, requestedModel),
  );
}

/**
 * 実行の起動に、食い違いが1つでもあるかを答える。
 *
 * @param launches 起動した順の記録。
 * @returns 食い違いが分かっている起動が1つでもあれば true。分からない起動は数えない。
 */
export function hasModelMismatch(launches: readonly RunLaunch[]): boolean {
  return launches.some((launch) => modelMismatchOf(launch) === true);
}
