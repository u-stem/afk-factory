import {
  type Dirent,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type {
  ExtensionTemplate,
  TemplatePushAnswer,
} from "@/server/application/ports/extension-template";
import {
  type GitIdentity,
  parseGitIdentity,
} from "@/server/domain/git-identity";
import { isFullName } from "@/server/domain/repository-name";
import { COMMIT_TRAILER } from "@/server/domain/run";
import {
  FACTORY_GIT_CONFIG,
  gitEnv,
  remoteGitConfig,
  SEND_STALL_SECONDS,
} from "@/server/infrastructure/git/remote-auth";
import type { ProcessRegistry } from "@/server/infrastructure/process/process-registry";
import {
  type CommandOutcome,
  runCommand,
} from "@/server/infrastructure/process/spawn-command";

// ひな形のコミットの題。手で作る手順(`docs/guide/repositories.md`)のコミットと同じにする。
// 題の後に、ファクトリーが関わったことを示す末尾の行(`COMMIT_TRAILER`)を、別の段落として足す。
const COMMIT_SUBJECT = "chore: add the extension layout";

// ひな形を置くブランチ。作った直後のリポジトリの既定のブランチ名は、利用者の GitHub の設定で変わるので、固定の名前で送る。
const BRANCH = "main";

// 失敗の理由に入れる標準エラーの最大の文字数。エラーは末尾に出ることが多いので、末尾を残す。
const MAX_STDERR_LENGTH = 2000;

/**
 * 作った直後の送信が、GitHub の側の遅れで断られたときに、もう1度送るまで待つ時間(ミリ秒)。
 *
 * 作ったばかりのリポジトリは、GitHub が少しの間、「Repository not found」と答えることがある。
 * 待つのは1回だけで、その後も断られたら、ひな形を送れなかったものとする。
 */
export const PUSH_RETRY_DELAY_MS = 3000;

// 遅れを疑う送信の失敗の文。git が GitHub の答えをそのまま出す(`remote: Repository not found.`)。
// ほかの失敗は、遅れではないので、送り直さない。
const NOT_FOUND_TEXT = /repository not found|repository '.*' not found/i;

/** ひな形の1つのファイル。`path` は、ひな形のフォルダの直下のファイルの名前。 */
export type TemplateFile = {
  readonly path: string;
  readonly content: Uint8Array;
};

/**
 * 同梱のひな形のフォルダを読む。
 *
 * 読むのは、`names` のファイルだけである。1つでも足りないか、ふつうのファイルでなければ、読めないものとする。
 * フォルダに、`names` にないものがあるときも、読めないものとする。エディタや OS が置いた余分なファイルを、利用者のリポジトリに送らないため。
 * リポジトリを作る要求のたびに読む(小さなファイルだけである)。
 *
 * @param directory ひな形のフォルダの絶対パス(`templates/product-extension/`)。
 * @param names 読むファイルの名前。フォルダの直下にあるものだけである。
 * @returns `names` の順に並べたファイル。
 * @throws フォルダを読めないとき、ファイルが足りないか、ふつうのファイルでないとき、`names` にないものがあるとき。
 */
export function readExtensionTemplate(
  directory: string,
  names: readonly string[],
): readonly TemplateFile[] {
  let present: Dirent[];
  try {
    present = readdirSync(directory, { withFileTypes: true });
  } catch (error) {
    throw new Error(
      `Cannot read the extension template at ${directory}: ${String(error)}`,
    );
  }
  const extra = present.filter((entry) => !names.includes(entry.name));
  if (extra.length > 0) {
    throw new Error(
      `The extension template has entries that are not part of it: ${extra.map((entry) => entry.name).join(", ")}`,
    );
  }
  return names.map((path) => {
    const entry = present.find((candidate) => candidate.name === path);
    if (entry === undefined || !entry.isFile()) {
      throw new Error(
        `The extension template lacks the regular file ${path} at ${directory}`,
      );
    }
    return {
      path,
      content: new Uint8Array(readFileSync(join(directory, path))),
    };
  });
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
 * ひな形を、git で最初のコミットにして、`gh` のログインで送る `ExtensionTemplate` を作る。
 *
 * ひな形は、`prepare` のたびに読む(`readExtensionTemplate`)。読めなければ、`prepare` が理由を返す。
 * コミットは、一時フォルダの中で作る。利用者の作業のフォルダや、サーバーを起動したフォルダでは作らない。
 * 一時フォルダは、システムの一時フォルダの下に、本人だけが読み書きできる権限で作り、どの結果でも消す。
 * コミットを作る git は、利用者の git の設定(名前、署名、フック、改行の変換、既定のブランチ名)を読まない。
 * 作者とコミッターは、`prepare` に渡された、利用者の名前とメールアドレスに決める。値は、呼ぶ側が先に読んで確かめる。ここでも、形を確かめ直す。
 * 題の後に、ファクトリーを共著者とする末尾の行(`COMMIT_TRAILER`)を書く。
 * ブランチは `main` に決める。
 * 送信は、ファクトリーのほかの送信と同じ道で認証する(`remote-auth.ts`)。gh のログインを、その1つのコマンドの間だけ git に貸す。
 * 作った直後の送信が、GitHub の側の遅れで断られたときは、一定の時間(`PUSH_RETRY_DELAY_MS`)を置いて、1度だけ送り直す。
 * すべての git に、フックと fsmonitor と自動の保守を動かさない設定を付ける(`FACTORY_GIT_CONFIG`)。
 * 例外は投げない。
 *
 * @param options `directory` はひな形のフォルダ。`names` は、その中のファイルの名前。
 *   `env` はサーバーの環境(`process.env`)。許した変数だけを git に写す。
 *   `timeoutMs` は、git のコマンドを1つ諦めるまでのミリ秒。
 *   `stallSeconds` は、push の転送が止まったとみなすまでの秒。省くと `SEND_STALL_SECONDS`。テストは短くする。
 *   `sleep` は、送り直すまで待つ関数。`main.ts` は `Bun.sleep` を渡し、テストは待たない関数を渡す。
 *   `pushUrl` は `owner/name` から送る先の URL を作る。省くと GitHub の HTTPS の URL。テストは一時フォルダを指す。
 *   `registry` があれば、動いているコマンドを登録し、`stopAll` で止められるようにする。
 * @returns ひな形を読んで送る ports。
 */
export function createGitExtensionTemplate(options: {
  readonly directory: string;
  readonly names: readonly string[];
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly timeoutMs: number;
  readonly stallSeconds?: number;
  readonly sleep: (ms: number) => Promise<void>;
  readonly pushUrl?: (fullName: string) => string;
  readonly registry?: ProcessRegistry;
}): ExtensionTemplate {
  const pushUrl =
    options.pushUrl ??
    ((fullName: string) => `https://github.com/${fullName}.git`);

  // コミットを作る git の環境。利用者の設定は読ませず、名前だけを渡された値にする。
  function localEnvOf(author: GitIdentity): Record<string, string> {
    return gitEnv(options.env, false, {
      GIT_CONFIG_GLOBAL: "/dev/null",
      GIT_CONFIG_NOSYSTEM: "1",
      GIT_AUTHOR_NAME: author.name,
      GIT_AUTHOR_EMAIL: author.email,
      GIT_COMMITTER_NAME: author.name,
      GIT_COMMITTER_EMAIL: author.email,
    });
  }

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
  function writeFiles(work: string, files: readonly TemplateFile[]): void {
    for (const file of files) {
      writeFileSync(join(work, file.path), file.content);
    }
  }

  // 失敗した最初の git の理由を返す。すべて成功すれば undefined。
  async function publish(
    work: string,
    fullName: string,
    localEnv: Record<string, string>,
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
        COMMIT_SUBJECT,
        "--message",
        COMMIT_TRAILER,
      ],
      work,
      localEnv,
    );
    if (commit?.exitCode !== 0) return failureDetail("git commit", commit);
    // 明示の対応で、利用者の設定の `push.default` に左右されず、このブランチだけを同じ名前で送る。
    // `--no-recurse-submodules` は、利用者の設定の `push.recurseSubmodules` で、ほかのリポジトリを送らないため。
    const send = () =>
      git(
        [
          ...remoteGitConfig(options.stallSeconds ?? SEND_STALL_SECONDS),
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
    let sent = await send();
    // 断られた文が、リポジトリが見つからないという遅れの文なら、少し待って、もう1度だけ送る。
    if (sent !== undefined && NOT_FOUND_TEXT.test(sent.stderr)) {
      await options.sleep(PUSH_RETRY_DELAY_MS);
      sent = await send();
    }
    return sent?.exitCode === 0 ? undefined : failureDetail("git push", sent);
  }

  // 作業のフォルダに、ひな形を書いて、コミットして、送る。作業のフォルダは、どの結果でも消す。例外は、理由にして返す。
  async function pushFiles(
    files: readonly TemplateFile[],
    fullName: string,
    author: GitIdentity,
  ): Promise<TemplatePushAnswer> {
    if (!isFullName(fullName)) {
      return { ok: false, detail: `invalid repository name: ${fullName}` };
    }
    let work: string | undefined;
    try {
      // mkdtemp は、本人だけが読み書きできる(0700)フォルダを作る。
      work = mkdtempSync(join(tmpdir(), "afk-template-"));
      writeFiles(work, files);
      const failure = await publish(work, fullName, localEnvOf(author));
      return failure === undefined
        ? { ok: true }
        : { ok: false, detail: failure };
    } catch (error) {
      return { ok: false, detail: `template push failed: ${String(error)}` };
    } finally {
      if (work !== undefined) rmSync(work, { recursive: true, force: true });
    }
  }

  return {
    prepare(author) {
      const identity = parseGitIdentity(author.name, author.email);
      if (identity === undefined) {
        return { ok: false, detail: "invalid author of the template commit" };
      }
      try {
        const files = readExtensionTemplate(options.directory, options.names);
        return {
          ok: true,
          push: (fullName) => pushFiles(files, fullName, identity),
        };
      } catch (error) {
        return { ok: false, detail: String(error) };
      }
    },
  };
}
