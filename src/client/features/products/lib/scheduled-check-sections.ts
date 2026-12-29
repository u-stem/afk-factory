import type { ProductScheduledCheckRow } from "@/client/features/products/api/products-api";
import {
  type CheckFacts,
  lastResultText,
  type NextRun,
  nextRunOf,
  stopReasonText,
} from "@/client/features/products/lib/scheduled-check-view";
import {
  scheduledCheckPath,
  type ScheduledCheckTarget,
} from "@/shared/scheduled-check-path";

/**
 * 点検を置く区切りの並び。画面の上から下の順である。
 *
 * - `attention`: 人が動くまで、実行できないか、結果を出せないもの。点検を読み取れないリポジトリも含める
 * - `planned`: 決めた時刻に実行するもの
 * - `unset`: 登録があり、まだ設定していないもの
 * - `disabled`: 人が無効にしたものと、設定ファイルから消えたもの
 */
const CHECK_SECTIONS = ["attention", "planned", "unset", "disabled"] as const;

/** 点検を置く区切り。 */
export type CheckSectionId = (typeof CHECK_SECTIONS)[number];

/** 区切りの見出し。詳細の、名前の上のラベルにも使う。 */
export const CHECK_SECTION_LABELS = {
  attention: "要対応",
  planned: "予定",
  unset: "未設定",
  disabled: "無効",
} as const satisfies Record<CheckSectionId, string>;

/**
 * 点検を置く区切りを決める。
 *
 * 無効にした点検は、コマンドが変わっていても人が動かなくてよいので、「要対応」に置かない。
 *
 * @param row サーバーが返した行。
 */
export function checkSectionOf(row: CheckFacts): CheckSectionId {
  if (row.setting === null) return "unset";
  if (!row.setting.enabled || row.state === "not_in_config") return "disabled";
  return stopReasonText(row) === undefined ? "planned" : "attention";
}

/** 一覧の行に出すもの。部品は、これを描くだけである。 */
export type CheckRowView = {
  readonly key: string;
  /** 行を押した先。`settings` は、設定ファイルの直し方が読める、プロダクトの設定の画面である。 */
  readonly target:
    | { readonly kind: "check"; readonly check: ScheduledCheckTarget }
    | {
        readonly kind: "settings";
        readonly productId: string;
        readonly repository: string;
      };
  /** 点検の名前。点検を読み取れないリポジトリでは、リポジトリの `owner/name`。 */
  readonly name: string;
  readonly product: string;
  /** 名前の下に添える、点検できない理由。 */
  readonly reason: string | undefined;
  /** 前回の結果。 */
  readonly last: string | undefined;
  /** 次に実行する時刻か、今の動き。 */
  readonly next: NextRun | undefined;
  /** 次に人がすること。 */
  readonly action: string | undefined;
};

type NamedRow = ProductScheduledCheckRow & { readonly name: string };

function isNamed(row: ProductScheduledCheckRow): row is NamedRow {
  return row.name !== null;
}

// 次に人がすること。デバイスでは、設定も承認もできないので、詳細で読めることだけを言う。
function actionOf(
  row: NamedRow,
  section: CheckSectionId,
  onPhone: boolean,
): string | undefined {
  if (section === "unset") return onPhone ? undefined : "設定する";
  if (section !== "attention") return undefined;
  return row.state === "command_changed" && !onPhone ? "承認する" : "確認する";
}

function toRowView(
  row: NamedRow,
  section: CheckSectionId,
  { now, onPhone }: { readonly now: Date; readonly onPhone: boolean },
): CheckRowView {
  const planned = section === "planned";
  const check = {
    productId: row.product.id,
    repository: row.repository.fullName,
    name: row.name,
  };
  return {
    key: scheduledCheckPath(check),
    target: { kind: "check", check },
    name: row.name,
    product: row.product.name,
    reason: stopReasonText(row),
    last: planned ? lastResultText(row) : undefined,
    next: planned ? nextRunOf(row, now) : undefined,
    action: actionOf(row, section, onPhone),
  };
}

// 予定の並べ替えに使う時刻。実行中のものを先に、時刻のないものを後に置く。
function dueOrder({ progress }: ProductScheduledCheckRow): number {
  if (progress === null) return Number.POSITIVE_INFINITY;
  if (progress.activity !== null) return 0;
  return progress.nextDueAt === null
    ? Number.POSITIVE_INFINITY
    : Date.parse(progress.nextDueAt);
}

// 時刻の早い順。同じなら、サーバーが返した順を保つ。
function byDue(a: ProductScheduledCheckRow, b: ProductScheduledCheckRow) {
  const [first, second] = [dueOrder(a), dueOrder(b)];
  return first === second ? 0 : first - second;
}

/** 一覧の区切り1つ。 */
export type CheckSectionView = {
  readonly id: CheckSectionId;
  /** 初めは見出しだけを出すか。 */
  readonly folds: boolean;
  readonly rows: readonly CheckRowView[];
};

/** 点検の一覧の組み立て。 */
export type CheckListModel = {
  /** 上から順に並べる区切り。点検のない区切りは含めない。 */
  readonly sections: readonly CheckSectionView[];
  /**
   * 点検が1つもないときに出す、登録の案内。
   *
   * `none` は、すべてのリポジトリを読めて、登録がない。`unknown` は、読めていないものがあるので、ないとは言えない。
   */
  readonly guide: "none" | "unknown" | undefined;
};

// 点検を読み取れなかった理由。まだ読んでいないだけのものは、理由にしない。
const UNREAD_REASONS: Partial<
  Record<ProductScheduledCheckRow["state"], string>
> = {
  config_invalid: "設定ファイルの形式が正しくないので、点検を読み取れません",
  config_unreadable: "設定ファイルを読み取れないので、点検を確認できません",
};

// 点検を読み取れないリポジトリの行。デバイスでは設定を直せないので、Mac で直すことだけを言う。
function unreadRowOf(
  { name, state, product, repository }: ProductScheduledCheckRow,
  onPhone: boolean,
): CheckRowView | undefined {
  const reason = UNREAD_REASONS[state];
  if (name !== null || reason === undefined) return undefined;
  return {
    key: repository.id,
    target: {
      kind: "settings",
      productId: product.id,
      repository: repository.fullName,
    },
    name: repository.fullName,
    product: product.name,
    reason,
    last: undefined,
    next: undefined,
    action: onPhone ? "Mac で直す" : "設定を直す",
  };
}

/**
 * 点検の一覧を組み立てる。
 *
 * 予定は、次の時刻が早い順に並べる。ほかの区切りは、サーバーが返した順(プロダクト、リポジトリ、ファイルに書いた順)を保つ。
 * 設定ファイルのないリポジトリは、サーバーが行を返さない。点検を登録していないだけなので、画面にも出さない。
 *
 * @param input `rows` は、すべてのプロダクトの行。`now` は今の時刻。`onPhone` は、デバイスの入口から開いたか。`failed` は、読み直せなかったプロダクトがあるか。
 */
export function scheduledCheckListModel(input: {
  readonly rows: readonly ProductScheduledCheckRow[];
  readonly now: Date;
  readonly onPhone: boolean;
  readonly failed: boolean;
}): CheckListModel {
  const { rows, failed } = input;
  const named = rows.filter(isNamed);
  const unread = rows.flatMap((row) => unreadRowOf(row, input.onPhone) ?? []);
  const sections = CHECK_SECTIONS.map((id) => {
    const mine = named.filter((row) => checkSectionOf(row) === id);
    const views = (id === "planned" ? mine.toSorted(byDue) : mine).map((row) =>
      toRowView(row, id, input),
    );
    return {
      id,
      folds: id === "disabled",
      rows: id === "attention" ? [...views, ...unread] : views,
    };
  }).filter((section) => section.rows.length > 0);
  const none = rows.length === 0 && !failed ? "none" : "unknown";
  return { sections, guide: named.length > 0 ? undefined : none };
}
