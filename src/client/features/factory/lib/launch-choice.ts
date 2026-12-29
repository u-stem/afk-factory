import type { FactorySettings } from "@/client/features/factory/api/factory-api";
import type { RecentEfforts } from "@/client/features/factory/api/recent-efforts-api";
import type { LastGood } from "@/client/lib/last-good-loader";

/** モデルの別名。 */
type LaunchModel = NonNullable<FactorySettings["agentModel"]>;

/** effort の値。 */
type LaunchEffort = NonNullable<FactorySettings["agentEffort"]>;

const MODEL_KEYS = [
  "agentModel",
  "planModel",
  "reviewModel",
  "textModel",
  "readinessModel",
] as const satisfies readonly (keyof FactorySettings)[];

type ModelKey = (typeof MODEL_KEYS)[number];

type EffortKey = "agentEffort" | "reviewEffort";

/** 画面で選ぶ、起動のモデルと effort の7つの設定。作業ごとの effort を選べるのは、レビューだけである。 */
export type LaunchChoices = Pick<FactorySettings, ModelKey | EffortKey>;

/** 選択欄が選んだ設定を指す、設定の名前。 */
type LaunchChoiceKey = keyof LaunchChoices;

/**
 * 選択欄で「選んでいない」(null)を表す値。
 *
 * Radix の選択肢は空の文字を値にできないので、null の代わりにこの文字を使う。モデルの別名と effort の値とは重ならない。
 */
export const UNSET_VALUE = "unset";

// 別名の名前。別名を足したら、型検査が、ここに名前のない別名を見つける。並びは下の一覧が決め、テストがサーバーの一覧と突き合わせる。
const MODEL_LABELS: Readonly<Record<LaunchModel, string>> = {
  fable: "Fable",
  opus: "Opus",
  sonnet: "Sonnet",
  haiku: "Haiku",
};

const MODEL_ORDER = [
  "fable",
  "opus",
  "sonnet",
  "haiku",
] as const satisfies readonly LaunchModel[];

// effort は、Claude Code が呼ぶ名前のまま出す。
const EFFORT_ORDER = [
  "low",
  "medium",
  "high",
  "xhigh",
  "max",
] as const satisfies readonly LaunchEffort[];

type Choice<Value extends string> = {
  readonly value: Value;
  readonly label: string;
};

/** モデルの選択肢。サーバーの一覧(`AGENT_MODEL_ALIASES`)と同じ並びである。層の向きで import できないので、テストが突き合わせる。 */
export const MODEL_CHOICES: readonly Choice<LaunchModel>[] = MODEL_ORDER.map(
  (value) => ({ value, label: MODEL_LABELS[value] }),
);

/** effort の選択肢。弱い方から並べる。サーバーの一覧(`AGENT_EFFORTS`)と同じ並びである。 */
export const EFFORT_CHOICES: readonly Choice<LaunchEffort>[] = EFFORT_ORDER.map(
  (value) => ({ value, label: value }),
);

/** モデルの選択欄の1つ分の行き先。基本か、作業の目的ごとの上書きか。 */
export type ModelRow = {
  /** 選択欄の左に見せる名前。作業の名前そのものである。 */
  readonly label: string;
  /** 読み上げの名前で、`label` の後ろに続く部分。見えない。 */
  readonly nameSuffix: string;
  /** 上書きか。基本は、選ばない(null)と、渡さない。上書きは、選ばないと、基本と同じになる。 */
  readonly override: boolean;
  /** 選択欄が保存する設定。 */
  readonly key: ModelKey;
};

/**
 * モデルを選ぶ行き先。基本と、作業の目的ごとの上書きの順に並べる。
 *
 * 順と名前は、サーバーの起動の目的(`LaunchPurpose`)に当たる。基本(`build`)は上書きを持たない。
 */
export const MODEL_ROWS = [
  { label: "基本", nameSuffix: "のモデル", override: false, key: "agentModel" },
  {
    label: "要件と設計",
    nameSuffix: "のモデル",
    override: true,
    key: "planModel",
  },
  {
    label: "レビュー",
    nameSuffix: "のモデル",
    override: true,
    key: "reviewModel",
  },
  {
    label: "PR の本文と回答",
    nameSuffix: "のモデル",
    override: true,
    key: "textModel",
  },
  {
    label: "進め方の判断",
    nameSuffix: "のモデル",
    override: true,
    key: "readinessModel",
  },
] as const satisfies readonly ModelRow[];

/** effort の選択欄の1つ分の行き先。形は、モデルの行き先(`ModelRow`)と同じである。 */
export type EffortRow = Omit<ModelRow, "key"> & { readonly key: EffortKey };

/**
 * effort を選ぶ行き先。基本と、レビューの上書きである。
 *
 * モデルの選択欄と同じ、名前と選択欄の1行にする。2つの行の選択欄の左端が揃うため。
 * モデルと違い、上書きは、基本を選んでいなくても出す。サーバーが、基本の空のまま受け付けるためである。
 */
export const EFFORT_ROWS = [
  {
    label: "基本",
    nameSuffix: "の effort",
    override: false,
    key: "agentEffort",
  },
  {
    label: "レビュー",
    nameSuffix: "の effort",
    override: true,
    key: "reviewEffort",
  },
] as const satisfies readonly EffortRow[];

/**
 * 選択欄の読み上げの名前を作る。
 *
 * 見える名前に、見えない続きを足す。例は「レビューのモデル」「レビューの effort」である。
 *
 * @param line 名前と、名前の続き。モデルの行き先(`ModelRow`)と、effort の行き先(`EffortRow`)が当たる。
 */
export function selectName(line: {
  readonly label: string;
  readonly nameSuffix: string;
}): string {
  return `${line.label}${line.nameSuffix}`;
}

/**
 * モデルの選択欄の選択肢を、先頭の「選んでいない」と一緒に作る。
 *
 * @param override 上書きの欄か。上書きの先頭は「基本と同じ」、基本の先頭は「指定しない」。
 * @returns 選択肢。値は、`UNSET_VALUE` か、別名である。
 */
export function modelOptions(override: boolean): readonly Choice<string>[] {
  return [unsetChoice(override), ...MODEL_CHOICES];
}

/**
 * effort の選択欄の選択肢を、先頭の「選んでいない」と一緒に作る。
 *
 * @param override 上書きの欄か。先頭の名前は、モデルの選択欄(`modelOptions`)と同じである。
 * @returns 選択肢。値は、`UNSET_VALUE` か、effort の値である。
 */
export function effortOptions(override: boolean): readonly Choice<string>[] {
  return [unsetChoice(override), ...EFFORT_CHOICES];
}

function unsetChoice(override: boolean): Choice<string> {
  return { value: UNSET_VALUE, label: override ? "基本と同じ" : "指定しない" };
}

/**
 * 選択欄に見せる値を答える。
 *
 * @param choices 今の7つの設定。
 * @param key 選択欄が保存する設定。
 * @returns 選んでいなければ `UNSET_VALUE`。
 */
export function selectValue(
  choices: LaunchChoices,
  key: LaunchChoiceKey,
): string {
  return choices[key] ?? UNSET_VALUE;
}

/**
 * モデルの行に出す選択欄の行き先を決める。
 *
 * 基本は、いつも出す。作業ごとの上書きは、基本を選んでいる間だけ出す。
 * 押せない選択欄を並べないため。
 *
 * @param choices 今の7つの設定。
 * @returns 出す行き先。基本が先頭。
 */
export function shownRows(choices: LaunchChoices): readonly ModelRow[] {
  return MODEL_ROWS.filter(
    (row) => !row.override || choices[MODEL_ROWS[0].key] !== null,
  );
}

/**
 * 基本が何に使われるかの説明。「モデル」の行の、作業ごとの選択欄の下に添える。
 *
 * 上書きの名前は、作業の名前そのものなので、説明しない。基本は、上書きの名前にない作業にも使うので、1文で伝える。
 */
export const BASE_NOTE =
  "基本は、実装、直し、調査と、ここで選んでいない作業に使います。";

/**
 * effort を指定していない最近の実行で使われた値の文を作る。基本の effort の選択欄の下に添える。
 *
 * 基本が「指定しない」の間だけ出す。値を選んでいる間は、選んだ値で動くので、伝えることがないため。
 *
 * @param choices 今の7つの設定。
 * @param recent モデルごとの、最近使われた値。一度も読めていなければ null。
 * @returns 添える文。値を選んでいるときと、記録がないか一度も読めていないときは undefined。
 */
export function recentEffortsNote(
  choices: LaunchChoices,
  recent: RecentEfforts | null,
): string | undefined {
  if (choices.agentEffort !== null) return undefined;
  if (recent === null || recent.length === 0) return undefined;
  const pairs = recent.map(({ model, effort }) => `${model} は ${effort}`);
  return `最近の実行で使われた effort: ${pairs.join("、")}`;
}

/**
 * 最近使われた値の読み直しの失敗を、前の内容を出しているとして知らせるかを決める。
 *
 * 記録がない答え(空の並び)からは、文を作らない。画面に古い値がないので、知らせない。
 *
 * @param loaded 最近使われた値を読んだ答え。
 */
export function showsStaleEfforts({
  value,
  stale,
}: LastGood<RecentEfforts>): boolean {
  return stale && value !== null && value.length > 0;
}

/**
 * 選んだ値を、設定への変更にする。
 *
 * 基本のモデルを「指定しない」に戻すときは、上書きも、同じ変更で空にする。上書きだけが残る設定を、サーバーが断るため。
 * 画面が今どう見せているかによらず、4つとも空にする。
 *
 * @param key 選択欄が保存する設定。
 * @param raw 選択欄が返した文字。
 * @returns 変える設定だけ。モデルや effort の選択肢にない文字なら undefined。
 */
export function choiceChanges(
  key: LaunchChoiceKey,
  raw: string,
): Partial<LaunchChoices> | undefined {
  if (key === "agentEffort" || key === "reviewEffort") {
    const effort = parseEffort(raw);
    return effort === undefined ? undefined : { [key]: effort };
  }
  const model = parseModel(raw);
  if (model === undefined) return undefined;
  const changes: Partial<LaunchChoices> = { [key]: model };
  if (key === MODEL_KEYS[0] && model === null) {
    for (const override of MODEL_KEYS.slice(1)) changes[override] = null;
  }
  return changes;
}

/**
 * ルートの loader の新しい値を、見た目に取り込むかを決める。
 *
 * 保存が飛んでいる間は取り込まない。取り込むと、選んだ値が、保存の前の値へ一度戻って見えるため。
 * 取り込むのは、保存がすべて終わった後である。
 *
 * @param loaded 前に取り込んだ loader の値。
 * @param current 今の loader の値。
 * @param inFlight 結果を待っている保存の数。
 * @returns 値が替わっていて、保存が飛んでいなければ true。
 */
export function adoptsLoaded(
  loaded: LaunchChoices,
  current: LaunchChoices,
  inFlight: number,
): boolean {
  return inFlight === 0 && JSON.stringify(loaded) !== JSON.stringify(current);
}

/**
 * ファクトリーの設定から、この画面が選ぶ7つを取り出す。
 *
 * ほかの設定が変わっても、選び直さないよう、7つだけを持つ。
 *
 * @param settings ファクトリーの設定。
 */
export function launchChoicesOf(settings: LaunchChoices): LaunchChoices {
  return {
    agentModel: settings.agentModel,
    planModel: settings.planModel,
    reviewModel: settings.reviewModel,
    textModel: settings.textModel,
    readinessModel: settings.readinessModel,
    agentEffort: settings.agentEffort,
    reviewEffort: settings.reviewEffort,
  };
}

/**
 * 設定への変更を、今の7つの設定に重ねる。
 *
 * @param choices 今の7つの設定。
 * @param changes 変える設定。
 */
export function applyChanges(
  choices: LaunchChoices,
  changes: Partial<LaunchChoices>,
): LaunchChoices {
  return { ...choices, ...changes };
}

function parseModel(raw: string): LaunchModel | null | undefined {
  if (raw === UNSET_VALUE) return null;
  return MODEL_CHOICES.find((choice) => choice.value === raw)?.value;
}

function parseEffort(raw: string): LaunchEffort | null | undefined {
  if (raw === UNSET_VALUE) return null;
  return EFFORT_CHOICES.find((choice) => choice.value === raw)?.value;
}
