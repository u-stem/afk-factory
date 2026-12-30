import type { DockerReadiness } from "@/server/application/ports/docker-readiness";
import {
  createSbxCall,
  type SbxOptions,
} from "@/server/infrastructure/sandbox/sbx-call";
import {
  parseSandboxList,
  parseSecretList,
} from "@/server/infrastructure/sandbox/sbx-list";

// 1つの読み出しを待つ時間の上限(ミリ秒)。着手の確かめの途中で待つので、答えない道具に、ほかの作業を長く止めさせない。
const READ_LIMIT_MS = 10_000;

// VM の中の Claude Code が使うログインの名前。
const CLAUDE_SERVICE = "anthropic";
// GitHub の認証の名前。登録があると、`sbx` が、どの VM からの通信にも付ける。API だけでなく、git の読み書きにも付く(sbx 0.57.0 で確かめた)。
const GITHUB_SERVICE = "github";

/**
 * `sbx` に聞く `DockerReadiness` を作る。
 *
 * Docker にログインしていないと、`sbx ls` が失敗する。Claude のログインと GitHub の認証は、`sbx secret ls` に名前だけが出る。
 *
 * @param options `sbx` を呼ぶのに要るもの。VM を使わないサーバーでは undefined。
 */
export function createSbxReadiness(
  options: SbxOptions | undefined,
): DockerReadiness {
  if (options === undefined) return { read: async () => "docker_not_ready" };
  const call = createSbxCall(options);
  return {
    async read() {
      const listed = await call(["ls", "--json"], { limitMs: READ_LIMIT_MS });
      if (!listed.ok || parseSandboxList(listed.stdout) === undefined) {
        return "docker_not_ready";
      }
      const stored = await call(["secret", "ls", "--json"], {
        limitMs: READ_LIMIT_MS,
      });
      const names = stored.ok ? parseSecretList(stored.stdout) : undefined;
      if (names === undefined) return "docker_not_ready";
      if (!names.includes(CLAUDE_SERVICE)) return "docker_login_missing";
      return names.includes(GITHUB_SERVICE) ? "docker_github_login" : null;
    },
  };
}
