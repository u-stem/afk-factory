import type {
  RepositorySetup,
  WorkItemKind,
} from "@/client/features/work-items/api/work-items-api";
import type { ProductOption } from "@/client/features/work-items/lib/work-item-product";
import type { Destination } from "@/client/lib/audit-item-destination";
import { code, plain, type TextPart } from "@/client/lib/text-parts";
import { CONFIG_PATH } from "@/shared/config-path";

/**
 * 追加のダイアログで選んだリポジトリ。選んでいないときは `none`。
 * 登録したリポジトリごとの状態の一覧そのものが読めていないときは `unavailable`。
 */
export type SetupTarget =
  | { readonly kind: "none" }
  | { readonly kind: "unavailable" }
  | {
      readonly kind: "repository";
      /** 登録した正式な表記。 */
      readonly repository: string;
      readonly config: RepositorySetup["config"];
      readonly setupInProgress: boolean;
    };

/** 種別を絞っている理由。絞っていなければ null。 */
export type KindRestriction =
  | { readonly kind: "setup_needed"; readonly repository: string }
  | { readonly kind: "setup_in_progress" }
  | { readonly kind: "config_present" }
  | { readonly kind: "invalid" }
  | { readonly kind: "unread" }
  | { readonly kind: "no_repository" };

/** 選べる種別。1つはある(選べる種別がなければ、画面が選ぶ先を失う)。並べる順に並ぶ。 */
export type ChoosableKinds = readonly [WorkItemKind, ...WorkItemKind[]];

// 調査は、設定のファイルがなくても選べる。コードを変えず、PR も作らないので、設定のファイルを要しない。
const WORK_KINDS: ChoosableKinds = ["feature", "bug", "chore", "investigation"];
const ALL_KINDS: ChoosableKinds = [
  "feature",
  "bug",
  "chore",
  "setup",
  "investigation",
];
// 先頭は、選んでいた種別が選べなくなったときの行き先になる。設定のファイルがないリポジトリでは、初期設定を先にする。
const SETUP_AND_INVESTIGATION: ChoosableKinds = ["setup", "investigation"];

/**
 * 登録したリポジトリの行を、読み取りから引く。同じリポジトリを2つのプロダクトに登録できるので、プロダクトも合わせて比べる。
 *
 * @param productId プロダクト。未定なら null。
 * @param repository リポジトリの正式な表記。決まらなければ null。
 * @param setups 登録したリポジトリごとの状態。
 * @returns 行。プロダクトかリポジトリが決まらないときと、一覧にないときは undefined。
 */
export function setupOf(
  productId: string | null,
  repository: string | null,
  setups: readonly RepositorySetup[],
): RepositorySetup | undefined {
  return setups.find(
    (setup) => setup.productId === productId && setup.repository === repository,
  );
}

/**
 * 選んだリポジトリの状態を、追加のダイアログの読み取りから引く。
 *
 * 一覧そのものが読めていないときと、一覧にそのリポジトリの行がないときを、分けて扱う。
 * 一覧が読めていて、その中にないリポジトリは、設定のファイルをまだ読んでいないものとして扱う。
 *
 * @param productId 選んでいるプロダクト。未定なら null。
 * @param repository 実際に使うリポジトリの正式な表記。決まらなければ null。
 * @param setups 登録したリポジトリごとの状態。一覧そのものが読めていない(一度も読めていない)ときは null。
 * @returns 選んだリポジトリの状態。一覧が読めていなければ `unavailable`、プロダクトかリポジトリが決まらなければ `none`。
 */
export function setupTargetOf(
  productId: string | null,
  repository: string | null,
  setups: readonly RepositorySetup[] | null,
): SetupTarget {
  if (setups === null) return { kind: "unavailable" };
  if (productId === null || repository === null) return { kind: "none" };
  const found = setupOf(productId, repository, setups);
  return {
    kind: "repository",
    repository,
    config: found?.config ?? "unknown",
    setupInProgress: found?.setupInProgress ?? false,
  };
}

/**
 * 選んだリポジトリで選べる種別と、絞っている理由を決める。
 *
 * - 設定のファイルがなく、終わっていない初期設定もないとき、選べるのは初期設定と調査だけである。調査は、設定のファイルを要しないため。
 * - それ以外は、初期設定を選べない。理由は、リポジトリの状態ごとに違う。調査は、どの状態でも選べる。
 * - 設定のファイルがなくて初期設定が進んでいるときは、ほかの種別を選べる。先に積んでおけて、初期設定が済むまで待つ。
 * - 状態の一覧そのものが読めていないときは、何も絞らず、理由の文も出さない。読めていないことを、リポジトリの設定のせいにしないため。
 * - 選べるかを決めるのは案内のためで、着手の決まりはサーバーが守る。
 *
 * @param target 選んだリポジトリ。
 * @param anyRepository 登録したリポジトリがあるか。なければ、リポジトリを選ぶ案内を出さない。
 * @returns 選べる種別(並べる順)と、絞っている理由。
 */
export function kindAvailability(
  target: SetupTarget,
  anyRepository: boolean,
): {
  readonly choosable: ChoosableKinds;
  readonly restriction: KindRestriction | null;
} {
  if (target.kind === "unavailable") {
    return { choosable: ALL_KINDS, restriction: null };
  }
  if (target.kind === "none") {
    return {
      choosable: WORK_KINDS,
      restriction: anyRepository ? { kind: "no_repository" } : null,
    };
  }
  switch (target.config) {
    case "missing":
      return target.setupInProgress
        ? {
            choosable: WORK_KINDS,
            restriction: { kind: "setup_in_progress" },
          }
        : {
            choosable: SETUP_AND_INVESTIGATION,
            restriction: {
              kind: "setup_needed",
              repository: target.repository,
            },
          };
    case "present":
      return { choosable: WORK_KINDS, restriction: { kind: "config_present" } };
    case "invalid":
      return { choosable: WORK_KINDS, restriction: { kind: "invalid" } };
    case "unknown":
      return { choosable: WORK_KINDS, restriction: { kind: "unread" } };
  }
}

/**
 * 作業するリポジトリを登録したプロダクトが、1つでもあるか。`kindAvailability` の `anyRepository` に渡す。
 *
 * @param products 生きているプロダクトの一覧。
 */
export function hasAnyRepository(products: readonly ProductOption[]): boolean {
  return products.some((product) => product.repositories.length > 0);
}

/**
 * 設定の行き先のリポジトリで選べる種別を決める。
 *
 * 案から足すダイアログが、行き先を選んで開くときに使う。開く前の入力は、リポジトリを選んでいないので、そこからは決められない。
 *
 * @param destination 使える設定の行き先(`liveDestination`)。
 * @param setups 登録したリポジトリごとの状態。一覧そのものが読めていない(null)ときは、絞らない。
 * @param products 生きているプロダクトの一覧。
 * @returns 行き先のリポジトリで選べる種別(`kindAvailability`)。
 */
export function choosableKindsAt(
  destination: Destination,
  setups: readonly RepositorySetup[] | null,
  products: readonly ProductOption[],
): ChoosableKinds {
  return kindAvailability(
    setupTargetOf(destination.productId, destination.repository, setups),
    hasAnyRepository(products),
  ).choosable;
}

/**
 * 種別を絞っている理由の文。種別の選択欄の下に1文だけ出す。
 *
 * @param restriction 絞っている理由。
 * @returns 文の片。パスとリポジトリの名前は名前の片にする。
 */
export function kindRestrictionParts(
  restriction: KindRestriction,
): readonly TextPart[] {
  switch (restriction.kind) {
    case "setup_needed":
      return [
        code(restriction.repository),
        plain(" には "),
        code(CONFIG_PATH),
        plain(" がないので初期設定と調査だけ選べます。"),
      ];
    case "setup_in_progress":
      return [plain("このリポジトリの初期設定がすでに進んでいます。")];
    case "config_present":
      return [plain("設定のファイルがあるので初期設定は不要です。")];
    case "invalid":
      return [
        code(CONFIG_PATH),
        plain(" の形が正しくないので初期設定は選べません。"),
      ];
    case "unread":
      return [
        plain("設定のファイルをまだ読んでいないので初期設定は選べません。"),
      ];
    case "no_repository":
      return [plain("リポジトリを選ぶと初期設定を選べるか分かります。")];
  }
}

/** 種別の選択欄に出す1つの選択肢。 */
export type KindChoice = {
  readonly kind: WorkItemKind;
  /** 押せない選択肢か。隠さず、押せない見た目で出す。 */
  readonly disabled: boolean;
};

/**
 * 4つの種別を、選べるかを付けて並べる。
 *
 * @param choosable 選べる種別。
 * @param all 並べる種別を、並べる順に並べたもの。
 * @returns 選択欄の選択肢。
 */
export function kindChoices(
  choosable: readonly WorkItemKind[],
  all: readonly WorkItemKind[],
): readonly KindChoice[] {
  return all.map((kind) => ({ kind, disabled: !choosable.includes(kind) }));
}
