import { ACCESS_FAILURE_REASONS } from "@/server/domain/preparation-access";

/** 確かめで流すコマンドの段階。`setup` は準備のコマンド、`checks` は検証のコマンド。流す順に並べる。 */
export const VERIFICATION_PHASES = ["setup", "checks"] as const;

type VerificationPhase = (typeof VERIFICATION_PHASES)[number];

/** 知らせに並べるパスの件数の上限。超えた分は切り、`truncated` を立てる。 */
export const MAX_NOTICE_PATHS = 20;

/** PR にできなかった理由。 */
export const PUBLISH_FAILURE_REASONS = [
  "commit_failed",
  ...ACCESS_FAILURE_REASONS,
  "leak_found",
  "leak_scan_failed",
  "ci_blocked",
  "push_failed",
  "pr_failed",
  "text_leak",
] as const;

export type PublishFailureReason = (typeof PUBLISH_FAILURE_REASONS)[number];

/**
 * 承認待ちに戻った試みが、人に見せる知らせ。
 *
 * `check_failed` の `run` と `outputTail` は、リポジトリの出力なので、画面では文字として出す。
 */
export type PreparationNotice =
  | {
      readonly kind: "check_failed";
      readonly phase: VerificationPhase;
      readonly name: string | null;
      readonly run: string;
      readonly outputTail: string;
    }
  | {
      readonly kind: "leftover";
      readonly phase: VerificationPhase;
      readonly paths: readonly string[];
      readonly truncated: boolean;
    }
  | {
      readonly kind: "changed";
      readonly paths: readonly string[];
      readonly truncated: boolean;
    }
  | { readonly kind: "interrupted" }
  | { readonly kind: "unsynced" }
  | {
      readonly kind: "publish_failed";
      readonly reason: PublishFailureReason;
      readonly detail: string | null;
    }
  | { readonly kind: "unexpected" };

/**
 * `CLAUDE.md` をどうしたか。
 *
 * `added` はコミットに入れた、`exists` は確かめたコミットに `path` が既にあったので入れなかった、
 * `ignored` は git が `CLAUDE.md` を無視しているので入れなかった、`dropped` は `CLAUDE.md` を置いた検証が落ち、外すと通ったので入れなかった、
 * `none` は承認になかった(古い行もこれとして読む)。
 */
export type ClaudeMdOutcome =
  | { readonly kind: "added" }
  | { readonly kind: "exists"; readonly path: string }
  | { readonly kind: "ignored" }
  | { readonly kind: "dropped" }
  | { readonly kind: "none" };

/** 確かめで流したコマンドと、その結果と、`CLAUDE.md` をどうしたか。 */
export type VerificationRecord = {
  readonly commands: readonly {
    readonly phase: VerificationPhase;
    readonly name: string | null;
    readonly run: string;
    readonly ok: boolean;
  }[];
  readonly claudeMd: ClaudeMdOutcome;
};

/**
 * 変わっていたら、確かめが古い前提で通りうるファイルの名前。どの深さでも当たる。
 * 依存の定義、ロックファイル、ツールの版の指定。
 */
export const WATCHED_FILE_NAMES: readonly string[] = [
  "package.json",
  "bun.lock",
  "bun.lockb",
  "package-lock.json",
  "npm-shrinkwrap.json",
  "yarn.lock",
  "pnpm-lock.yaml",
  "pnpm-workspace.yaml",
  "deno.json",
  "deno.lock",
  "Cargo.toml",
  "Cargo.lock",
  "go.mod",
  "go.sum",
  "pyproject.toml",
  "uv.lock",
  "poetry.lock",
  "Pipfile",
  "Pipfile.lock",
  "requirements.txt",
  "Gemfile",
  "Gemfile.lock",
  "composer.json",
  "composer.lock",
  "mise.toml",
  ".tool-versions",
];

/**
 * 確かめの前後で変わったパスのうち、変わっていたとみなすものを選ぶ。
 *
 * @param paths 変わったパス。リポジトリ直下からの相対パス。
 * @param sources 案が挙げた出どころのパス。
 * @returns 渡した順のまま、`.afk-factory/` の下、一覧の名前、出どころに当たるパス。
 */
export function watchedChanges(
  paths: readonly string[],
  sources: readonly string[],
): string[] {
  const names = new Set(WATCHED_FILE_NAMES);
  const known = new Set(sources);
  return paths.filter((path) => {
    const name = path.slice(path.lastIndexOf("/") + 1);
    return (
      path.startsWith(".afk-factory/") || names.has(name) || known.has(path)
    );
  });
}

/**
 * パスの並びを、知らせに載せる件数に切る。
 *
 * @returns 上限までのパスと、切ったかどうか。
 */
export function noticePaths(paths: readonly string[]): {
  readonly paths: readonly string[];
  readonly truncated: boolean;
} {
  return {
    paths: paths.slice(0, MAX_NOTICE_PATHS),
    truncated: paths.length > MAX_NOTICE_PATHS,
  };
}
