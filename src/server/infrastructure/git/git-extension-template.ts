import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative } from "node:path";

import type {
  ExtensionTemplate,
  TemplatePushAnswer,
} from "@/server/application/ports/extension-template";
import { isFullName } from "@/server/domain/repository-name";
import {
  FACTORY_GIT_CONFIG,
  gitEnv,
  REMOTE_AUTH,
} from "@/server/infrastructure/git/remote-auth";
import type { ProcessRegistry } from "@/server/infrastructure/process/process-registry";
import {
  type CommandOutcome,
  runCommand,
} from "@/server/infrastructure/process/spawn-command";

/**
 * ひな形のコミットの作者とコミッター。ファクトリーが自分の名前で作るコミットは、これだけである。
 *
 * 利用者の git の設定は読まない。利用者の名前とメールアドレスを、作ったリポジトリのコミットに残さないため。
 * メールアドレスの `.invalid` は、RFC 2606 が予約した、実在しない名前である。ほかのアカウントのものに見えない。
 * エージェントのコミットの共著者の行(`COMMIT_TRAILER`)とは別である。これはエージェントではなく、ファクトリーが作る。
 */
export const TEMPLATE_COMMIT_IDENTITY = {
  name: "afk-factory",
  email: "noreply@afk-factory.invalid",
} as const;

// ひな形のコミットの題。手で作る手順(`docs/guide/repositories.md`)のコミットと同じにする。
const COMMIT_MESSAGE = "chore: add the extension layout";

// ひな形を置くブランチ。作った直後のリポジトリの既定のブランチ名は、利用者の GitHub の設定で変わるので、固定の名前で送る。
const BRANCH = "main";

// 失敗の理由に入れる標準エラーの最大の文字数。エラーは末尾に出ることが多いので、末尾を残す。
const MAX_STDERR_LENGTH = 2000;

/** ひな形の1つのファイル。`path` は、ひな形のフォルダからの、`/` で区切った相対パス。 */
export type TemplateFile = {
  readonly path: string;
  readonly content: Uint8Array;
};

// フォルダの中のすべての項目を、入れ子の中まで並べる。読めなければ、場所を添えて投げる。
function listEntries(directory: string) {
  try {
    return readdirSync(directory, { recursive: true, withFileTypes: true });
  } catch (error) {
    throw new Error(
      `Cannot read the extension template at ${directory}: ${String(error)}`,
    );
  }
}

/**
 * 同梱のひな形のフォルダを読む。
 *
 * ふつうのファイルだけを受ける。フォルダは中を読む。シンボリックリンクなどは、作ったリポジトリに写さないので、断る。
 * 起動のときに1度だけ読む(`main.ts`)。読めないか、ファイルが1つもなければ投げる。
 * 壊れた同梱のひな形で、空のリポジトリを作らないため。
 *
 * @param directory ひな形のフォルダの絶対パス(`templates/product-extension/`)。
 * @returns ファイルを、パスの順に並べたもの。
 * @throws フォルダを読めないとき、ふつうのファイルでないものがあるとき、ファイルが1つもないとき。
 */
export function readExtensionTemplate(
  directory: string,
): readonly TemplateFile[] {
  const files: TemplateFile[] = [];
  for (const entry of listEntries(directory)) {
    if (entry.isDirectory()) continue;
    const absolute = join(entry.parentPath, entry.name);
    const path = relative(directory, absolute);
    if (!entry.isFile()) {
      throw new Error(
        `The extension template has an entry that is not a regular file: ${path}`,
      );
    }
    files.push({ path, content: new Uint8Array(readFileSync(absolute)) });
  }
  if (files.length === 0) {
    throw new Error(`The extension template at ${directory} holds no file`);
  }
  return files.sort(
    (a, b) => Number(a.path > b.path) - Number(a.path < b.path),
  );
}

// 動かせなかったときと、終わりが 0 でなかったときの、人が読める理由。標準エラーが空のときは、終了コードを理由にする。
function failureDetail(
  command: string,
  outcome: CommandOutcome | undefined,
): string {
  if (outcome === undefined) {
    return `${command} could not run or did not finish`;
  }
  const stderr = outcome.stderr.trim().slice(-MAX_STDERR_LENGTH);
  return stderr === ""
    ? `${command} failed (exit ${outcome.exitCode})`
    : `${command} failed: ${stderr}`;
}

/**
 * ひな形を、git で最初のコミットにして、`gh` のログインで push する `ExtensionTemplate` を作る。
 *
 * コミットは、一時フォルダの中で作る。利用者の作業のフォルダや、サーバーを起動したフォルダでは作らない。
 * 一時フォルダは、システムの一時フォルダの下に、本人だけが読み書きできる権限で作り、どの結果でも消す。
 * コミットを作る git は、利用者の git の設定(名前、署名、フック、改行の変換、既定のブランチ名)を読まない。
 * 名前は `TEMPLATE_COMMIT_IDENTITY`、ブランチは `main` に決める。
 * push は、ファクトリーの ほかの push と同じ道で認証する(`remote-auth.ts`)。gh のログインを、その1つのコマンドの間だけ git に貸す。
 * すべての git に、フックと fsmonitor と自動の保守を動かさない設定を付ける(`FACTORY_GIT_CONFIG`)。
 * 例外は投げない。
 *
 * @param options `files` はひな形(`readExtensionTemplate` の結果)。
 *   `env` はサーバーの環境(`process.env`)。許した変数だけを git に写す。
 *   `timeoutMs` は、git のコマンドを1つ諦めるまでのミリ秒。
 *   `pushUrl` は `owner/name` から push の先の URL を作る。省くと GitHub の HTTPS の URL。テストは一時フォルダを指す。
 *   `registry` があれば、動いているコマンドを登録し、`stopAll` で止められるようにする。
 * @returns ひな形を push する ports。
 */
export function createGitExtensionTemplate(options: {
  readonly files: readonly TemplateFile[];
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly timeoutMs: number;
  readonly pushUrl?: (fullName: string) => string;
  readonly registry?: ProcessRegistry;
}): ExtensionTemplate {
  const pushUrl =
    options.pushUrl ??
    ((fullName: string) => `https://github.com/${fullName}.git`);

  // コミットを作る git の環境。利用者の設定を読ませず、名前を決まったものにする。
  const localEnv = gitEnv(options.env, false, {
    GIT_CONFIG_GLOBAL: "/dev/null",
    GIT_CONFIG_NOSYSTEM: "1",
    GIT_AUTHOR_NAME: TEMPLATE_COMMIT_IDENTITY.name,
    GIT_AUTHOR_EMAIL: TEMPLATE_COMMIT_IDENTITY.email,
    GIT_COMMITTER_NAME: TEMPLATE_COMMIT_IDENTITY.name,
    GIT_COMMITTER_EMAIL: TEMPLATE_COMMIT_IDENTITY.email,
  });

  function git(
    args: readonly string[],
    cwd: string,
    env: Record<string, string>,
  ): Promise<CommandOutcome | undefined> {
    return runCommand(["git", ...FACTORY_GIT_CONFIG, ...args], {
      cwd,
      env,
      timeoutMs: options.timeoutMs,
      registry: options.registry,
    });
  }

  // 作業のフォルダに、ひな形のファイルを書く。
  function writeFiles(work: string): void {
    for (const file of options.files) {
      const target = join(work, ...file.path.split("/"));
      mkdirSync(dirname(target), { recursive: true });
      writeFileSync(target, file.content);
    }
  }

  // 失敗した最初の git の理由を返す。すべて成功すれば undefined。
  async function publish(
    work: string,
    fullName: string,
  ): Promise<string | undefined> {
    // `--template=` で、利用者の設定のテンプレートを写さない。テンプレートはフックを含みうるため。
    const init = await git(
      ["init", "--quiet", "--template=", `--initial-branch=${BRANCH}`, work],
      work,
      localEnv,
    );
    if (init?.exitCode !== 0) return failureDetail("git init", init);
    const add = await git(["add", "--all"], work, localEnv);
    if (add?.exitCode !== 0) return failureDetail("git add", add);
    // 改行の変換と署名は、利用者の設定を読まないので、効かない。念のため、引数でも切る。
    const commit = await git(
      [
        "-c",
        "core.autocrlf=false",
        "-c",
        "commit.gpgsign=false",
        "commit",
        "--quiet",
        "--no-verify",
        "--no-gpg-sign",
        "--message",
        COMMIT_MESSAGE,
      ],
      work,
      localEnv,
    );
    if (commit?.exitCode !== 0) return failureDetail("git commit", commit);
    // 明示の対応で、利用者の設定の `push.default` に左右されず、このブランチだけを同じ名前で送る。
    // `--no-recurse-submodules` は、利用者の設定の `push.recurseSubmodules` で、ほかのリポジトリを送らないため。
    const push = await git(
      [
        ...REMOTE_AUTH,
        "push",
        "--quiet",
        "--no-verify",
        "--no-recurse-submodules",
        "--",
        pushUrl(fullName),
        `refs/heads/${BRANCH}:refs/heads/${BRANCH}`,
      ],
      work,
      gitEnv(options.env, true),
    );
    return push?.exitCode === 0 ? undefined : failureDetail("git push", push);
  }

  return {
    async push(fullName): Promise<TemplatePushAnswer> {
      if (!isFullName(fullName)) {
        return { ok: false, detail: `invalid repository name: ${fullName}` };
      }
      // mkdtemp は、本人だけが読み書きできる(0700)フォルダを作る。
      const work = mkdtempSync(join(tmpdir(), "afk-template-"));
      try {
        writeFiles(work);
        const failure = await publish(work, fullName);
        return failure === undefined
          ? { ok: true }
          : { ok: false, detail: failure };
      } catch (error) {
        return { ok: false, detail: `template push failed: ${String(error)}` };
      } finally {
        rmSync(work, { recursive: true, force: true });
      }
    },
  };
}
