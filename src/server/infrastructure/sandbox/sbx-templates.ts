import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";

import type { SandboxOutcome } from "@/server/application/ports/run-sandbox";
import type { SandboxTemplates } from "@/server/application/ports/sandbox-templates";
import { privateTemp } from "@/server/infrastructure/private-temp";
import {
  createSbxCall,
  type SbxFailure,
  type SbxOptions,
} from "@/server/infrastructure/sandbox/sbx-call";
import {
  parseTemplateList,
  type SbxTemplate,
} from "@/server/infrastructure/sandbox/sbx-list";
import { createSbxSandbox } from "@/server/infrastructure/sandbox/sbx-sandbox";

// 道具を入れるのを待つ時間の上限(ミリ秒)。ふだんは40秒ほどで、ほとんどは取得にかかる。
const RECIPE_TIMEOUT_MS = 600_000;
// 保存を待つ時間の上限(ミリ秒)。ふだんは30秒ほどかかる。
const SAVE_TIMEOUT_MS = 300_000;

// GitHub から取る mise。中身を SHA-256 で確かめる。版を上げるときは、その版の `SHASUMS256.txt` から写す。
const MISE_VERSION = "v2026.12.14";
const MISE_SHA256 =
  "ccb47c46a9e728ab2fb7943219d8ea42ab290084febd5fe090253d1a6484aba7";
// リポジトリが版を選ばないときの Node。偶数の版が、長く直される版(LTS)である。
const NODE_VERSION = "24";

// 道具を入れる手順。土台は Debian で、zsh、mise、Bun、Node がない。sbx が動く Mac は Apple シリコンだけなので、arm64 を取る。
// - `apt-get` は、間を置いてやり直す。配布元との通信が途切れることも、VM が自分で流すもの(`sbx-sandbox.ts`)と重なることもあるため
// - Node がないと、Node 用の道具を Bun が代わりに動かし、VM の中継と合わずに失敗することがある
// - Bun は、Mac のサーバーが動いているのと同じ絶対パスにも置く。フックのコマンドが、そのパスで起こすため(`extension-files.ts`)
// - mise の道具は、shims から見つける。`PATH` には、コマンドを流すときに足す(`sandbox-process.ts`)
const RECIPE = `set -eu
bun_path=$1 bun_version=$2 claude_version=$3
apt() { sudo DEBIAN_FRONTEND=noninteractive apt-get -qq "$@"; }
tries=0
until apt update && apt install -y --no-install-recommends zsh; do
  tries=$((tries + 1))
  [ "$tries" -lt 20 ] || exit 1
  sleep 3
done
curl -fsSL -o /tmp/mise https://github.com/jdx/mise/releases/download/${MISE_VERSION}/mise-${MISE_VERSION}-linux-arm64
echo "${MISE_SHA256}  /tmp/mise" | sha256sum -c --quiet
sudo install -m 755 /tmp/mise /usr/local/bin/mise
rm /tmp/mise
mise use --global --yes --quiet node@${NODE_VERSION} "bun@$bun_version"
mise reshim
sudo mkdir -p "$(dirname "$bun_path")"
sudo cp "$(mise which bun)" "$bun_path"
[ "$(claude --version | cut -d" " -f1)" = "$claude_version" ] || claude install "$claude_version"`;

// ひな形を作る間だけ使う VM の名前の始まり。
const BUILDER_PREFIX = "afk-template-";
// 作る途中でサーバーが強制終了すると、その VM が残る。これより古ければ、だれも作っていない。上の待つ時間の上限をすべて足しても、30分に届かないためである。
const LEFT_BEHIND_MS = 60 * 60 * 1000;

const refused = (output: string): SbxFailure => ({
  ok: false,
  reason: "refused",
  output,
});

/**
 * Docker Sandboxes(`sbx`)で、道具を入れた VM のひな形を作る。
 *
 * 名前は、作り方と、入れる道具の版から決める。どれかが変わると名前も変わるので、作り直すかを、名前があるかだけで決められる。
 *
 * @public
 * @param options `sbx` を呼ぶのに要るもの。
 *   `claudeVersion` は、この Mac の claude の版を読む関数。読めなければ null。同じ版を、VM にも入れる。
 *   `bun` は、この Mac のサーバーが動いている Bun の絶対パスと版。
 *   `repository` は、ひな形の名前の前半。同じ名前のほかの版は、古いものとして消す。
 *   同じ Mac で動くほかのサーバー(開発用など)とは、分けて渡すこと。同じにすると、互いのひな形を消し合う。
 * @returns ひな形の ports。
 */
export function createSbxTemplates(
  options: SbxOptions & {
    readonly claudeVersion: () => Promise<string | null>;
    readonly bun: { readonly path: string; readonly version: string };
    readonly repository: string;
  },
): SandboxTemplates {
  const call = createSbxCall(options);
  const sandbox = createSbxSandbox(options);
  const { bun, repository } = options;

  // ファクトリーが作ったひな形だけの一覧。
  async function listOwn(): Promise<
    { readonly ok: true; readonly own: readonly SbxTemplate[] } | SbxFailure
  > {
    const answer = await call(["template", "ls", "--json"]);
    if (!answer.ok) return answer;
    const templates = parseTemplateList(answer.stdout);
    if (templates === undefined) {
      return refused("the list of templates could not be read");
    }
    return {
      ok: true,
      own: templates.filter(
        (one) => one.repository === `docker.io/library/${repository}`,
      ),
    };
  }

  // ID で消す。名前で消すと、VM を作ったときに `sbx` が同じ中身に付けた、別の名前が残る。
  // 消せないものがあっても、残りを消す。返すのは、最初の失敗である。
  async function discard(
    templates: readonly SbxTemplate[],
  ): Promise<SandboxOutcome> {
    let outcome: SandboxOutcome = { ok: true };
    for (const { id } of templates) {
      const answer = await call(["template", "rm", "--force", id]);
      if (!answer.ok && outcome.ok) outcome = answer;
    }
    return outcome;
  }

  // 道具を入れた VM を1台作り、保存して、消す。
  async function build(
    template: string,
    claudeVersion: string,
  ): Promise<SandboxOutcome> {
    const name = `${BUILDER_PREFIX}${crypto.randomUUID().slice(0, 8)}`;
    // VM には、見せるフォルダが1つ要る。
    const folder = mkdtempSync(join(privateTemp(), "afk-template-"));
    try {
      const made = await sandbox.create({
        name,
        mounts: [{ path: folder, readOnly: false }],
        cpus: 2,
        memoryMib: 2048,
        template: null,
        hostPort: null,
      });
      if (!made.ok) return made;
      const recipe = ["exec", "--no-progress", name, "/bin/sh", "-c", RECIPE];
      const steps = [
        () =>
          call([...recipe, "recipe", bun.path, bun.version, claudeVersion], {
            limitMs: RECIPE_TIMEOUT_MS,
          }),
        // 動いている VM は、保存できない。
        () => call(["stop", name]),
        () =>
          call(["template", "save", name, template], {
            limitMs: SAVE_TIMEOUT_MS,
          }),
      ];
      for (const step of steps) {
        const answer = await step();
        if (!answer.ok) return answer;
      }
      return { ok: true };
    } finally {
      await call(["rm", "--force", name], { untracked: true });
      rmSync(folder, { recursive: true, force: true });
    }
  }

  // 消せなくても、ディスクを使うだけなので、次に用意するときにまた消す。
  async function removeLeftBehind(): Promise<void> {
    const before = Date.now() - LEFT_BEHIND_MS;
    for (const one of (await sandbox.list()) ?? []) {
      if (!one.name.startsWith(BUILDER_PREFIX)) continue;
      if (one.createdAt.getTime() < before) await sandbox.remove(one.name);
    }
  }

  async function prepareOnce(): ReturnType<SandboxTemplates["prepare"]> {
    const claudeVersion = await options.claudeVersion();
    if (claudeVersion === null) {
      return refused("the version of claude could not be read");
    }
    const tag = new Bun.CryptoHasher("sha256")
      .update(JSON.stringify([RECIPE, bun.path, bun.version, claudeVersion]))
      .digest("hex")
      .slice(0, 16);
    const template = `${repository}:${tag}`;
    const listed = await listOwn();
    if (!listed.ok) return listed;
    await removeLeftBehind();
    if (!listed.own.some((one) => one.tag === tag)) {
      const built = await build(template, claudeVersion);
      if (!built.ok) return built;
    }
    // 消せなくても、ディスクを使うだけなので、次に用意するときにまた消す。
    await discard(listed.own.filter((one) => one.tag !== tag));
    return { ok: true, template };
  }

  let preparing: ReturnType<SandboxTemplates["prepare"]> | undefined;
  return {
    prepare() {
      preparing ??= prepareOnce().finally(() => {
        preparing = undefined;
      });
      return preparing;
    },
    async removeAll() {
      // 作っている途中のものも消すために、作り終わるのを待つ。
      await Promise.allSettled([preparing]);
      const listed = await listOwn();
      return listed.ok ? discard(listed.own) : listed;
    },
  };
}
