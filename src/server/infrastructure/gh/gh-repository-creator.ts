import type {
  CreateRepositoryAnswer,
  ExtensionRepositoryCreator,
} from "@/server/application/ports/extension-repository-creator";
import {
  type ExtensionRepositoryRefusal,
  parseExtensionRepositoryName,
} from "@/server/domain/extension-repository";
import type { GhFailure } from "@/server/domain/gh-failure";
import { isFullName } from "@/server/domain/repository-name";
import { ghQueryEnv } from "@/server/infrastructure/gh/gh-env";
import {
  EXIT_AUTH_REQUIRED,
  EXIT_FAILED,
  EXIT_OK,
  HTTP_UNAUTHORIZED,
  RATE_LIMIT_TEXT,
  tellUnwritten,
  usesEnvToken,
} from "@/server/infrastructure/gh/gh-outcome";
import { privateTemp } from "@/server/infrastructure/private-temp";
import type { ProcessRegistry } from "@/server/infrastructure/process/process-registry";
import {
  type CappedCommandResult,
  runCommandResult,
} from "@/server/infrastructure/process/spawn-command";

// `gh repo create` が、非対話のとき(端末でないとき)に標準出力に出す、作ったリポジトリの URL の行。
const REPOSITORY_URL =
  /^https:\/\/github\.com\/([A-Za-z0-9-]+\/[A-Za-z0-9._-]+)$/;

// 同じ名前のリポジトリがあるときの文。GraphQL の誤りも、REST の誤り(HTTP 422)も、この文を含む。
const NAME_TAKEN_TEXT = /already exists/i;

// owner がないか、その owner に作れないときの文。
// 組織を引けない(HTTP 404)、引けない owner、権限がない、組織が SAML を求めている、トークンの範囲が足りない、のどれかである。
const OWNER_DENIED_TEXT =
  /Could not resolve to an? (?:Organization|User)|HTTP 404|HTTP 403|permission|cannot create|not allowed|SAML|Resource not accessible/i;

// リクエストを GitHub に送る前に起きた失敗の文。接続できない、名前を引けない。送っていないので、何も作られていない。
const NEVER_SENT = /^error connecting to |connection refused|no such host/m;

// GitHub が確かに断った文。HTTP の 4xx(入力の検証の誤りなど)だけである。
// `GraphQL:` で始まる誤りは含めない。GitHub は、作った後でも、「Something went wrong while executing your query」や時間切れの誤りを返しうる。
const REFUSED_TEXT = /HTTP 4\d\d\b/;

function refused(
  code: ExtensionRepositoryRefusal | GhFailure,
): CreateRepositoryAnswer {
  return { ok: false, outcome: "refused", code };
}

const UNKNOWN: CreateRepositoryAnswer = { ok: false, outcome: "unknown" };

// 標準出力の、最初の、リポジトリの URL の行から、`owner/name` を読む。
function createdName(stdout: string): string | undefined {
  for (const line of stdout.split("\n")) {
    const [, fullName] = REPOSITORY_URL.exec(line.trim()) ?? [];
    if (fullName !== undefined && isFullName(fullName)) return fullName;
  }
  return undefined;
}

/**
 * `gh repo create` を1回動かした結果を、作ったリポジトリか、確かに作られていないことか、分からないことに読み替える。
 *
 * 作るのは副作用なので、試し直すと二重に作りうる。確かに作られていないと言えるものだけを `refused` にする。
 * - 起動できなかった、認証が要る(終了コード 4、HTTP 401)、回数の上限、送る前の接続の失敗: 作られていない
 * - 終了コード 1 で、同じ名前がある、owner に作れない、HTTP の 4xx で断られた: 作られていない
 * - 終了コード 0 で、リポジトリの URL が読める: 作った
 * - 時間切れ、出力が大きすぎた、終了コード 0 でも URL が読めない、HTTP の 5xx、知らない文の GraphQL の誤り、読み取れないほかの失敗: 分からない。作られたかもしれない
 *
 * 文の見分けは、gh 2.108.0 の文で、LC_ALL=C で訳させない。見分けられない失敗は、`unknown` に倒れる。
 *
 * @param result gh を動かした結果。
 * @param envToken gh に環境変数のトークンを渡したか(`usesEnvToken`)。
 */
function judgeCreate(
  result: CappedCommandResult,
  envToken: boolean,
): CreateRepositoryAnswer {
  if (result === "not_started") return refused("gh_missing");
  if (result === "stopped" || result === "too_large") return UNKNOWN;
  if (result.exitCode === EXIT_AUTH_REQUIRED) {
    return refused("gh_unauthenticated");
  }
  if (result.exitCode === EXIT_OK) {
    const fullName = createdName(result.stdout);
    return fullName === undefined ? UNKNOWN : { ok: true, fullName };
  }
  if (result.exitCode !== EXIT_FAILED) return UNKNOWN;
  const { stderr } = result;
  if (stderr.includes(HTTP_UNAUTHORIZED)) {
    return refused(envToken ? "gh_token_rejected" : "gh_unauthenticated");
  }
  if (RATE_LIMIT_TEXT.test(stderr)) return refused("gh_rate_limited");
  if (NAME_TAKEN_TEXT.test(stderr)) return refused("name_taken");
  if (OWNER_DENIED_TEXT.test(stderr)) return refused("owner_denied");
  if (NEVER_SENT.test(stderr)) return refused("gh_network");
  return REFUSED_TEXT.test(stderr) ? refused("rejected") : UNKNOWN;
}

/**
 * `gh repo create` で、GitHub に非公開のリポジトリを作る `ExtensionRepositoryCreator` を作る。
 *
 * 認証は `gh` に任せる。環境変数は、問い合わせと書き込みの gh と同じ作り方で渡す(`ghQueryEnv`)。
 * 引数は `repo create --private -- <name>` で、公開の種類は固定である。名前は `--` の後に置き、オプションとは読まれない。
 * 名前は、gh を動かす前に、domain の決まり(`parseExtensionRepositoryName`)で確かめ直す。合わなければ、gh を動かさずに断る。
 * 作業フォルダは、git の文脈のない一時フォルダにする。サーバーを起動したフォルダのリポジトリを、gh に読ませないため。
 * clone も push もさせない。作るのは、空のリポジトリだけである。
 * 標準出力の大きさに上限があり、超えたら結果が分からないものとして扱う。
 * 結果の読み替えは、`judgeCreate` が決める。例外は投げない。
 *
 * @param options `command` は実行する gh のパスか名前。
 *   `env` はサーバーの環境(`process.env`)。
 *   `timeoutMs` は、gh を諦めるまでのミリ秒。
 *   `maxStdoutBytes` は、gh の標準出力の大きさの上限。
 *   どれも `main.ts` が既定を渡し、テストは偽の gh を渡す。
 *   `registry` があれば、動いている gh を登録する。止めるときにまとめて止められ、更新の前の確かめが、動いている数に数える。
 *   `onUnwritten` は、作られたか分からないときに、失敗の種類を渡す先。この答えだけは、種類を持たないためである。省くと渡さない。
 * @returns リポジトリを作る ports。
 */
export function createGhRepositoryCreator(options: {
  readonly command: string;
  readonly registry?: ProcessRegistry | undefined;
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly timeoutMs: number;
  readonly maxStdoutBytes: number;
  readonly onUnwritten?: ((failure: GhFailure) => void) | undefined;
}): ExtensionRepositoryCreator {
  return {
    async createPrivate(argument) {
      if (!parseExtensionRepositoryName(argument).ok) {
        return refused("rejected");
      }
      const env = ghQueryEnv(options.env);
      const result = await runCommandResult(
        [options.command, "repo", "create", "--private", "--", argument],
        {
          cwd: privateTemp(),
          env,
          timeoutMs: options.timeoutMs,
          registry: options.registry,
          maxStdoutBytes: options.maxStdoutBytes,
        },
      );
      const envToken = usesEnvToken(env);
      const answer = judgeCreate(result, envToken);
      if (!answer.ok && answer.outcome === "unknown") {
        tellUnwritten(options.onUnwritten, result, envToken);
      }
      return answer;
    },
  };
}
