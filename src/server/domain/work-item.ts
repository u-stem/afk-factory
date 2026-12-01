import {
  countGraphemes,
  type FieldError,
  type Result,
} from "@/server/domain/validation";

// 上限などの決まりは、ここの生成関数だけに書く。
// 画面と presentation には書かない。サーバーが返したエラーを、画面が項目の下に出す。
const TITLE_MAX_LENGTH = 200;
const DESCRIPTION_MAX_LENGTH = 10_000;
const CRITERION_MAX_LENGTH = 500;

const WORK_ITEM_KINDS = ["feature", "bug", "chore"] as const;
const WORK_ITEM_STATUSES = ["todo"] as const;

type WorkItemKind = (typeof WORK_ITEM_KINDS)[number];
type WorkItemStatus = (typeof WORK_ITEM_STATUSES)[number];

type AcceptanceCriterion = {
  readonly id: string;
  readonly text: string;
  /** 項目の中での順番。0 から数える。 */
  readonly position: number;
};

/**
 * 新しく作った作業項目。
 *
 * 並び順は持たない。リポジトリが、追加と同時に末尾の値を振るため。
 */
export type NewWorkItem = {
  readonly id: string;
  readonly title: string;
  readonly kind: WorkItemKind;
  /** ないときは空文字。 */
  readonly description: string;
  readonly status: WorkItemStatus;
  readonly createdAt: Date;
  readonly acceptanceCriteria: readonly AcceptanceCriterion[];
};

/** DB から読み戻した作業項目。読み戻したものだけが並び順を持つ。 */
export type WorkItem = NewWorkItem & {
  /** 小さいほど優先する。同じ値なら ID の順に並べる。 */
  readonly position: number;
};

/** 一覧に並べる作業項目。受け入れ条件は、本文を持たずに件数だけを持つ。 */
export type WorkItemSummary = Omit<
  WorkItem,
  "description" | "acceptanceCriteria"
> & {
  readonly acceptanceCriterionCount: number;
};

/** 作業項目にする前の入力。値の形は検査済みで、決まりに合うかどうかをこれから確かめる。 */
type WorkItemInput = {
  readonly title: string;
  readonly kind: string;
  readonly description: string;
  /** 受け入れ条件の文章。ID は、作るときに振る。 */
  readonly acceptanceCriteria: readonly string[];
};

/** 決まりに合うと確かめた入力。タイトルと条件の文章は、前後の空白を除いてある。 */
export type ValidWorkItemInput = {
  readonly title: string;
  readonly kind: WorkItemKind;
  readonly description: string;
  readonly acceptanceCriteria: readonly string[];
};

/**
 * 作業項目を作るときだけ呼ぶ、ID と時刻の取り出し口。
 *
 * 値でなく関数で受けるのは、決まりに合わない入力のために ID を使い切らないため。
 */
type WorkItemSource = {
  readonly generateId: () => string;
  readonly now: () => Date;
};

// 種別と状態は、DB では検査しない文字列なので、読み戻すときにも確かめる。
type StoredFields = {
  readonly kind: string;
  readonly status: string;
  readonly createdAt: Date;
};

type StoredWorkItem = Omit<WorkItem, keyof StoredFields> & StoredFields;

type StoredWorkItemSummary = Omit<WorkItemSummary, keyof StoredFields> &
  StoredFields;

// 判定は型ガードの1か所に書く。呼び出し側は結果を変数に取り、エラーの列挙と型の絞り込みの両方に使う。
function isWorkItemKind(value: string): value is WorkItemKind {
  return WORK_ITEM_KINDS.some((kind) => kind === value);
}

function isWorkItemStatus(value: string): value is WorkItemStatus {
  return WORK_ITEM_STATUSES.some((status) => status === value);
}

function requiredText(field: string, text: string, max: number): FieldError[] {
  const length = countGraphemes(text);
  if (length === 0) return [{ field, code: "required" }];
  if (length > max) return [{ field, code: "too_long", max }];
  return [];
}

function optionalText(field: string, text: string, max: number): FieldError[] {
  return countGraphemes(text) > max ? [{ field, code: "too_long", max }] : [];
}

function invalidValue(field: string): FieldError[] {
  return [{ field, code: "invalid_value" }];
}

/**
 * 作業項目にする入力が、決まりに合うかを確かめる。
 *
 * タイトルと受け入れ条件の文章は、前後の空白を除いてから数える。
 * 受け入れ条件の件数は見ない。件数の決まりは、追加のユースケースが持つ。
 *
 * @param input 確かめる入力。
 * @returns 決まりに合えば空白を除いた入力を、合わなければ理由をすべて返す。
 */
export function validateWorkItemInput(
  input: WorkItemInput,
): Result<ValidWorkItemInput> {
  const title = input.title.trim();
  const { kind } = input;
  const acceptanceCriteria = input.acceptanceCriteria.map((text) =>
    text.trim(),
  );

  const kindIsValid = isWorkItemKind(kind);

  const errors = [
    ...requiredText("title", title, TITLE_MAX_LENGTH),
    ...(kindIsValid ? [] : invalidValue("kind")),
    ...optionalText("description", input.description, DESCRIPTION_MAX_LENGTH),
    ...acceptanceCriteria.flatMap((text, position) =>
      requiredText(
        `acceptanceCriteria.${position}`,
        text,
        CRITERION_MAX_LENGTH,
      ),
    ),
  ];
  if (!kindIsValid || errors.length > 0) return { ok: false, errors };

  return {
    ok: true,
    value: {
      title,
      kind,
      description: input.description,
      acceptanceCriteria,
    },
  };
}

/**
 * 決まりに合う入力から、新しい作業項目を作る。
 *
 * 項目の ID、受け入れ条件の ID（並びの順）、登録日時の順に、`source` から1度ずつ取り出す。
 *
 * @param input `validateWorkItemInput` が確かめた入力。
 * @param source ID と登録日時を取り出す関数。呼び出し側が ports から作って渡す。
 * @returns 状態を `todo` にした作業項目。
 */
export function createWorkItem(
  input: ValidWorkItemInput,
  source: WorkItemSource,
): NewWorkItem {
  const id = source.generateId();
  const acceptanceCriteria = input.acceptanceCriteria.map((text, position) => ({
    id: source.generateId(),
    text,
    position,
  }));
  return {
    id,
    title: input.title,
    kind: input.kind,
    description: input.description,
    status: "todo",
    createdAt: source.now(),
    acceptanceCriteria,
  };
}

// 上限は見ない。後で上限を変えても、古い行を読めるようにするため。
function restore<T extends StoredFields>(
  stored: T,
): Result<
  T & { readonly kind: WorkItemKind; readonly status: WorkItemStatus }
> {
  const { kind, status } = stored;
  const kindIsValid = isWorkItemKind(kind);
  const statusIsValid = isWorkItemStatus(status);
  const errors = [
    ...(kindIsValid ? [] : invalidValue("kind")),
    ...(statusIsValid ? [] : invalidValue("status")),
    ...(Number.isNaN(stored.createdAt.getTime())
      ? invalidValue("createdAt")
      : []),
  ];
  if (!kindIsValid || !statusIsValid || errors.length > 0) {
    return { ok: false, errors };
  }
  return { ok: true, value: { ...stored, kind, status } };
}

/**
 * DB から読み戻した値を、作業項目に戻す。
 *
 * @param stored DB の1行と、その受け入れ条件。
 * @returns 種別、状態、登録日時が正しければ作業項目を、正しくなければ理由を返す。
 */
export function restoreWorkItem(stored: StoredWorkItem): Result<WorkItem> {
  return restore(stored);
}

/**
 * DB から読み戻した一覧用の値を、一覧の作業項目に戻す。
 *
 * @param stored DB の1行と、受け入れ条件の件数。
 * @returns 種別、状態、登録日時が正しければ一覧の作業項目を、正しくなければ理由を返す。
 */
export function restoreWorkItemSummary(
  stored: StoredWorkItemSummary,
): Result<WorkItemSummary> {
  return restore(stored);
}
