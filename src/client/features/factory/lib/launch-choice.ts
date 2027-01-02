import type { FactorySettings } from "@/client/features/factory/api/factory-api";

/** モデル。claude の別名と、codex のモデルの名前。 */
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

// モデルの名前。モデルを足したら、型検査が、ここに名前のないモデルを見つける。並びは下の一覧が決め、テストがサーバーの一覧と突き合わせる。
const MODEL_LABELS: Readonly<Record<LaunchModel, string>> = {
  fable: "Fable",
  opus: "Opus",
  sonnet: "Sonnet",
  haiku: "Haiku",
  "gpt-6.3-astra": "GPT-6.3 Astra",
  "gpt-6.2-sol": "GPT-6.2 Sol",
  "gpt-6-luna": "GPT-6 Luna",
};

const CODEX_MODEL_ORDER = [
  "gpt-6.3-astra",
  "gpt-6.2-sol",
  "gpt-6-luna",
] as const satisfies readonly LaunchModel[];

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

/** claude のモデルの選択肢。サーバーの一覧(`AGENT_MODEL_ALIASES`)と同じ並びである。層の向きで import できないので、テストが突き合わせる。 */
export const MODEL_CHOICES: readonly Choice<LaunchModel>[] = MODEL_ORDER.map(
  (value) => ({ value, label: MODEL_LABELS[value] }),
);

// codex のモデルの選択肢。claude のモデルの後ろに並べる。
const CODEX_MODEL_CHOICES: readonly Choice<LaunchModel>[] =
  CODEX_MODEL_ORDER.map((value) => ({ value, label: MODEL_LABELS[value] }));

function isCodexModel(model: LaunchModel | null): boolean {
  return CODEX_MODEL_CHOICES.some(({ value }) => value === model);
}

// codex のモデルを選んでいる行に添える説明。
const CODEX_NOTE = "Codex で動かします。";

// 基本に codex のモデルを選んでいる間、`CODEX_NOTE` の後ろに続ける説明。何を断るかの SSOT は、サーバーの `codexGapsOf` である。
const CODEX_BASE_NOTE =
  "初期設定と、Docker を使う作業は、まだできません。コマンドの囲いを求めない設定か、skill などの拡張があるリポジトリの作業も、同じです。";

// レビューを codex で動かす間、レビューの行に添える説明。基本と同じにしていて、基本が codex のモデルのときも添える。
const CODEX_REVIEW_NOTE =
  "PR のレビューは、コードを動かさずに読むだけになります。";

// codex にログインしていない間、codex のモデルを選んでいる最初の行に添える案内。ログインの行は、同じページの終わりにあり、選択欄からは見えないため。
const CODEX_LOGIN_NOTE =
  "Codex のログインを確認できるまで、新しい作業は始まりません。状態は、このページの「アカウント」に出ます。";

/**
 * 選択欄の下に添える、codex の説明を決める。
 *
 * @param choices 今の7つの設定。
 * @param key 選択欄が保存する設定。
 * @param codexLoggedOut codex のログインが要るのに、していないか。
 * @returns 説明。添えないなら undefined。
 */
export function modelNoteOf(
  choices: LaunchChoices,
  key: ModelKey,
  codexLoggedOut: boolean,
): string | undefined {
  const chosen = isCodexModel(choices[key]);
  const reviews =
    key === "reviewModel" &&
    isCodexModel(choices.reviewModel ?? choices.agentModel);
  const first = MODEL_KEYS.find((other) => isCodexModel(choices[other]));
  const notes = [
    chosen ? CODEX_NOTE : "",
    chosen && key === "agentModel" ? CODEX_BASE_NOTE : "",
    reviews ? CODEX_REVIEW_NOTE : "",
    codexLoggedOut && key === first ? CODEX_LOGIN_NOTE : "",
  ].join("");
  return notes === "" ? undefined : notes;
}

/** effort の選択肢。弱い方から並べる。サーバーの一覧(`AGENT_EFFORTS`)と同じ並びである。 */
export const EFFORT_CHOICES: readonly Choice<LaunchEffort>[] = EFFORT_ORDER.map(
  (value) => ({ value, label: value }),
);

/** モデルの選択欄の1つ分の行き先。基本か、作業の目的ごとの上書きか。 */
export type ModelRow = {
  /** 行の名前の頭。作業の名前そのものである。 */
  readonly label: string;
  /** 行の名前で、`label` の後ろに続く部分。 */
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
 * 選択欄の行の名前を作る。
 *
 * 例は「レビューのモデル」「レビューの effort」である。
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
 * @param row 選択欄の行き先。上書きの先頭は「基本と同じ」、基本の先頭は「指定しない」。
 * @param base 今の基本のモデル。PR の本文と回答には、同じ CLI で動くモデルだけを並べる。実装のセッションを続けるためである。
 * @returns 選択肢。値は、`UNSET_VALUE` か、モデルである。
 */
export function modelOptions(
  row: Pick<ModelRow, "key" | "override">,
  base: LaunchModel | null,
): readonly Choice<string>[] {
  return [unsetChoice(row.override), ...modelChoicesOf(row.key, base)];
}

function modelChoicesOf(
  key: ModelKey,
  base: LaunchModel | null,
): readonly Choice<LaunchModel>[] {
  if (key !== "textModel") return [...MODEL_CHOICES, ...CODEX_MODEL_CHOICES];
  return isCodexModel(base) ? CODEX_MODEL_CHOICES : MODEL_CHOICES;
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
 * 基本が何に使われるかの説明。作業ごとの行が出ている間だけ、基本のモデルの行に添える。
 *
 * 上書きの名前は、作業の名前そのものなので、説明しない。基本は、上書きの名前にない作業にも使うので、1文で伝える。
 */
const BASE_NOTE =
  "基本は、実装、直し、調査と、ここで選んでいない作業に使います。";

/**
 * 基本のモデルの選択欄の下に添える説明を決める。
 *
 * @param choices 今の7つの設定。
 * @param codexLoggedOut codex のログインが要るのに、していないか。
 * @returns 説明。基本を選んでいなければ undefined。
 */
export function baseNoteOf(
  choices: LaunchChoices,
  codexLoggedOut: boolean,
): string | undefined {
  if (choices.agentModel === null) return undefined;
  return `${BASE_NOTE}${modelNoteOf(choices, "agentModel", codexLoggedOut) ?? ""}`;
}

/**
 * 選んだ値を、設定への変更にする。
 *
 * 基本のモデルを「指定しない」に戻すときは、上書きも、同じ変更で空にする。上書きだけが残る設定を、サーバーが断るため。
 * 画面が今どう見せているかによらず、4つとも空にする。
 * 基本のモデルを、別の CLI のものに替えるときは、PR の本文と回答のモデルも空にする。残すと、サーバーが断るためである。
 *
 * @param choices 今の7つの設定。
 * @param key 選択欄が保存する設定。
 * @param raw 選択欄が返した文字。
 * @returns 変える設定だけ。モデルや effort の選択肢にない文字なら undefined。
 */
export function choiceChanges(
  choices: LaunchChoices,
  key: LaunchChoiceKey,
  raw: string,
): Partial<LaunchChoices> | undefined {
  if (key === "agentEffort" || key === "reviewEffort") {
    const effort = parseEffort(raw);
    return effort === undefined ? undefined : { [key]: effort };
  }
  const model = parseModel(key, choices.agentModel, raw);
  if (model === undefined) return undefined;
  const changes: Partial<LaunchChoices> = { [key]: model };
  if (key !== MODEL_KEYS[0]) return changes;
  if (model === null) {
    for (const override of MODEL_KEYS.slice(1)) changes[override] = null;
  } else if (
    choices.textModel !== null &&
    isCodexModel(model) !== isCodexModel(choices.textModel)
  ) {
    changes.textModel = null;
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

function parseModel(
  key: ModelKey,
  base: LaunchModel | null,
  raw: string,
): LaunchModel | null | undefined {
  if (raw === UNSET_VALUE) return null;
  return modelChoicesOf(key, base).find((choice) => choice.value === raw)
    ?.value;
}

function parseEffort(raw: string): LaunchEffort | null | undefined {
  if (raw === UNSET_VALUE) return null;
  return EFFORT_CHOICES.find((choice) => choice.value === raw)?.value;
}
