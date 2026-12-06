import type {
  CiChoice,
  CiFinding,
  CiRecheckFailure,
} from "@/client/features/products/api/products-api";
import { describeRepositoryError } from "@/client/features/products/lib/product-errors";
import { connectionFailureMessage } from "@/client/lib/form-errors";

/**
 * 文の1片。`code` が真の片は、名前として、コードの字体で出す。
 *
 * `tight` が真の片は、全角のかっこ。名前の片の隣で、かっこの字の空きを詰めて出す。
 */
export type TextPart = {
  readonly text: string;
  readonly code: boolean;
  readonly tight?: boolean;
};

// ワークフローのフォルダのパス。サーバーの `WORKFLOW_DIR` と同じ値。フォルダごと読めなかった見つかったものの `path` に当たる。
const WORKFLOW_DIR_PATH = ".github/workflows";

function plain(text: string): TextPart {
  return { text, code: false };
}

// 名前の片に接する全角のかっこ。字の空きで、名前との間が開いて見えないよう、詰める印を付ける。
function tight(text: string): TextPart {
  return { text, code: false, tight: true };
}

function code(text: string): TextPart {
  return { text, code: true };
}

/** 判断が要るときの、行の中の帯の見出し。 */
export const CI_EXPOSURE_TITLE =
  "CI が、エージェントのコードに secrets を渡すおそれがあります";

/** 判断が要るときの、直し方の案内。後ろに、GitHub の Actions の設定の画面へのリンクを添える。 */
export const CI_EXPOSURE_GUIDANCE: readonly TextPart[] = [
  plain("secrets を既定のブランチに限った Environment に移し、"),
  code("GITHUB_TOKEN"),
  plain(" を read にしてください。"),
];

/** 受け入れ済みのリポジトリの行の下に、小さく出す文。押すと、受け入れたものが開く。 */
export const CI_ACCEPTED_TEXT = "CI の危険を受け入れています";

/** 止めて進めているリポジトリの行の下に、小さく出す文。押すと、受け入れたものが開く。 */
export const CI_HELD_TEXT = "ワークフローの変更を止めて進めています";

/** 受け入れ済みと、止めて進めている行の、開いた中に置く操作の文。 */
export const CI_CHANGE_CHOICE_TEXT = "進め方を変える";

/** 進め方の名前。 */
export const CI_CHOICE_LABELS = {
  hold_ci_files: "ワークフローの変更だけ止める",
  accept: "止めずに進める",
} as const satisfies Record<CiChoice, string>;

/** ダイアログに並べる進め方の順。既定の「ワークフローの変更だけ止める」を上に置く。 */
export const CI_CHOICES: readonly CiChoice[] = ["hold_ci_files", "accept"];

/**
 * 進め方ごとの、防げることと防げないことの文を作る。ダイアログの選択肢の下に1行ずつ出す。
 *
 * 「ワークフローの変更だけ止める」の防げないことには、見つかったものの、既定のブランチの立場で動くワークフローを挙げる。
 *
 * @param choice 進め方。
 * @param findings ダイアログが見せる、見つかったもの。
 * @returns 防げることと、防げないことの文の片。
 */
export function ciChoiceNotes(
  choice: CiChoice,
  findings: readonly CiFinding[],
): {
  readonly prevents: readonly TextPart[];
  readonly misses: readonly TextPart[];
} {
  if (choice === "accept") {
    return {
      prevents: [
        plain(
          "防げること: なし。CI のファイルの変更は、PR の記録に印を付けるだけです",
        ),
      ],
      misses: [
        plain(
          "防げないこと: ワークフローを書き換えて、secrets や権限を新しく使うこと",
        ),
      ],
    };
  }
  // 同じワークフローが、きっかけごとに別の見つかったものになるので、パスで1つにする。
  const workflows = [
    ...new Set(
      findings.flatMap((finding) =>
        finding.kind === "base_context_workflow" ? [finding.path] : [],
      ),
    ),
  ];
  return {
    prevents: [
      plain(
        "防げること: ワークフローや action を書き換えて、secrets や権限を新しく使うこと",
      ),
    ],
    misses: [
      plain(
        "防げないこと: 今あるワークフローの中で、エージェントのコードが secrets に届くこと",
      ),
      ...(workflows.length === 0
        ? []
        : [
            plain("。既定のブランチの立場で動く "),
            ...workflows.flatMap((path, index) =>
              index === 0 ? [code(path)] : [plain("、"), code(path)],
            ),
            plain(" が、PR のコードを動かすこと"),
          ]),
    ],
  };
}

/**
 * 「進め方を変える」ボタンの名前。画面に何行も並ぶので、リポジトリの名前を含める。画面の文字を含む。
 *
 * @param fullName リポジトリの `owner/name`。
 * @returns ボタンの `aria-label`。
 */
export function ciChangeChoiceLabel(fullName: string): string {
  return `${fullName} の CI の${CI_CHANGE_CHOICE_TEXT}`;
}

/** まだ調べていないリポジトリの行の下に出す文。後ろに「確かめ直す」を置く。 */
export const CI_UNCHECKED_TEXT = "CI をまだ確かめていません";

/**
 * 「確かめ直す」ボタンの名前。画面に何行も並ぶので、リポジトリの名前を含める。画面の文字(「確かめ直す」)を含む。
 *
 * @param fullName リポジトリの `owner/name`。
 * @returns ボタンの `aria-label`。
 */
export function ciRecheckLabel(fullName: string): string {
  return `${fullName} の CI を確かめ直す`;
}

/**
 * 「分かったうえで進める」ボタンの名前。画面に何行も並ぶので、リポジトリの名前を含める。画面の文字を含む。
 *
 * @param fullName リポジトリの `owner/name`。
 * @returns ボタンの `aria-label`。
 */
export function ciAcceptLabel(fullName: string): string {
  return `${fullName} の CI を分かったうえで進める`;
}

/** 受け入れの確認のダイアログの見出し。 */
export const CI_ACCEPT_TITLE = "CI の危険を分かったうえで進めますか？";

/** 受け入れようとした間に、見つかったものが替わっていたときの、エラーのトーストの文。 */
export const CI_STALE_MESSAGE =
  "CI の状態が変わりました。もう一度確かめてください。";

// リポジトリ全体の、読めなかった設定の文。Environment ごとの設定と `GITHUB_TOKEN` は、名前を挟むので `unreadableParts` が組み立てる。
const UNREADABLE_TEXTS = {
  actions_permissions: "Actions が有効かを読めませんでした",
  secrets: "Actions の secrets を読めませんでした",
  organization_secrets: "組織の secrets を読めませんでした",
  environments: "Environment の一覧を読めませんでした",
  branch_protection_rules: "ブランチの保護のルールを読めませんでした",
  branch_rulesets: "ブランチの ruleset を読めませんでした",
} as const;

function unreadableParts(
  finding: Extract<CiFinding, { readonly kind: "unreadable" }>,
): readonly TextPart[] {
  switch (finding.source) {
    case "environment_branch_policies":
      return [
        plain("Environment "),
        code(finding.environment),
        plain(" の使えるブランチを読めませんでした"),
      ];
    case "environment_secrets":
      return [
        plain("Environment "),
        code(finding.environment),
        plain(" の secrets を読めませんでした"),
      ];
    case "workflow_permissions":
      return [code("GITHUB_TOKEN"), plain(" の既定の権限を読めませんでした")];
    case "workflow_files":
      return [
        plain(
          finding.path === WORKFLOW_DIR_PATH
            ? "ワークフローのフォルダ "
            : "ワークフローのファイル ",
        ),
        code(finding.path),
        plain(" を読めませんでした"),
      ];
    default:
      return [plain(UNREADABLE_TEXTS[finding.source])];
  }
}

/**
 * 見つかったもの1件の文を、片に分けて作る。行の中の帯と、受け入れのダイアログと、受け入れ済みの表示で使う。
 *
 * @param finding 見つかったもの。
 * @returns 文の片。secrets、Environment、`GITHUB_TOKEN` の名前は、名前の片にする。
 */
export function ciFindingParts(finding: CiFinding): readonly TextPart[] {
  switch (finding.kind) {
    case "repository_secret":
      return [plain("リポジトリの secret: "), code(finding.name)];
    case "organization_secret":
      return [plain("組織の secret: "), code(finding.name)];
    case "environment_secret":
      return [
        plain("Environment "),
        code(finding.environment),
        plain(" の secret: "),
        code(finding.name),
        plain("（エージェントのブランチからも使える）"),
      ];
    case "token_write":
      return [code("GITHUB_TOKEN"), plain(" の既定の権限が write")];
    case "can_approve_reviews":
      return [plain("ワークフローに PR の承認を許している")];
    case "base_context_workflow":
      return [
        plain("既定のブランチの立場で動くワークフロー: "),
        code(finding.path),
        tight("（"),
        code(finding.trigger),
        tight("）"),
      ];
    case "unreadable":
      return unreadableParts(finding);
  }
}

// 詳細の属性(登録日時、更新日時)と同じ書き方にする。work-items の機能の関数は、機能をまたいで読めないので、同じ設定をここに置く。
const dateTimeFormat = new Intl.DateTimeFormat("ja-JP", {
  dateStyle: "long",
  timeStyle: "short",
});

/**
 * 受け入れた日時を書く(`2026年12月5日 9:05 に受け入れました`)。表示する場所の時間帯で書く。
 *
 * @param acceptedAt 受け入れた時刻(ISO 8601)。
 * @returns 書いた文。
 */
export function ciAcceptedAtText(acceptedAt: string): string {
  return `${dateTimeFormat.format(new Date(acceptedAt))} に受け入れました`;
}

/**
 * CI を確かめ直せなかった理由を、CI の表示の下に出す文にする。
 *
 * gh の失敗は、リポジトリの欄のエラーと同じ文(`gh-failure-text.ts` の種類ごとの文)にする。ログインとトークンの問題には、直し方を添える。
 * プロダクトかリポジトリがないこと(`not_found`)は受けない。文を出さずに、画面を読み直すため。
 *
 * @param failure 確かめ直しの API の失敗。
 * @returns 日本語の文。
 */
export function ciRecheckFailureMessage(
  failure: Exclude<CiRecheckFailure, { readonly reason: "not_found" }>,
): string {
  return failure.reason === "gh"
    ? describeRepositoryError({ field: "repository", code: failure.code })
    : connectionFailureMessage(failure.reason);
}
