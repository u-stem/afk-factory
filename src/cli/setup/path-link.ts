import { join, resolve } from "node:path";

import { shellWord } from "@/cli/lib/shell";
import { stripControl, toOneLine } from "@/cli/lib/text";
import type { EntryKind, ServiceHost } from "@/cli/service/host";
import type { Outcome } from "@/cli/setup/outcome";

// リンクを置く先。ホームの下の、この順で、最初に使えるものを選ぶ。
// PATH にあって、書き込めるフォルダだけを使う。mise の置き場所のような、ほかの道具のフォルダには置かない。
const PLACES = [".local/bin", ".bun/bin"] as const;

/** `PATH` の、`afkctl` についての状態。 */
export type PathLink =
  | {
      /** PATH の `afkctl` が、このチェックアウトのものに行き着く。 */
      readonly kind: "linked";
      readonly path: string;
    }
  | {
      /** PATH に、このチェックアウトのものでない `afkctl` がある。 */
      readonly kind: "elsewhere";
      readonly path: string;
      readonly entry: EntryKind;
      /** リンクをたどった先。たどれなければ undefined。 */
      readonly target: string | undefined;
    }
  | {
      /** PATH になく、リンクを置けるフォルダがある。 */
      readonly kind: "place";
      readonly dir: string;
    }
  | {
      /** PATH になく、リンクを置けるフォルダもない。 */
      readonly kind: "none";
      /** `~/.local/bin` が PATH に入っているか。 */
      readonly suggestedOnPath: boolean;
    };

/**
 * このチェックアウトの `bin/afkctl` の絶対パス。
 *
 * @param host 環境。
 */
export function launcherPath(host: ServiceHost): string {
  return join(host.root, "bin", "afkctl");
}

// PATH の絶対パスの要素を、正規にして、重複を除いて並べる。相対パスと空の要素は、シェルの作業のフォルダで意味が変わるので、見ない。
function pathDirs(path: string | undefined): string[] {
  const dirs: string[] = [];
  for (const entry of (path ?? "").split(":")) {
    if (!entry.startsWith("/")) continue;
    const dir = resolve(entry);
    if (!dirs.includes(dir)) dirs.push(dir);
  }
  return dirs;
}

/**
 * PATH の `afkctl` が、このチェックアウトのものかを調べる。何も書かない。
 *
 * PATH の順に探して、最初に見つかったものだけを見る。シェルが呼ぶのは、それだからである。
 * 実行できるかは問わない。ある名前は、上書きしない。
 * リンクをたどった本当のパスが、このチェックアウトの `bin/afkctl` と同じなら、このチェックアウトのものとする。
 * `bun link` の2段のリンクも、`ln -s` のリンクも、同じに扱える。
 * 見つからなければ、リンクを置けるフォルダを探す。
 *
 * @param host 環境。
 */
export async function inspectPathLink(host: ServiceHost): Promise<PathLink> {
  const own = launcherPath(host);
  const ownReal = (await host.files.realPath(own)) ?? own;
  const dirs = pathDirs(host.env["PATH"]);
  for (const dir of dirs) {
    const candidate = join(dir, "afkctl");
    const entry = await host.files.entryKind(candidate);
    if (entry === undefined) continue;
    const target = await host.files.realPath(candidate);
    if (target === ownReal) return { kind: "linked", path: candidate };
    return { kind: "elsewhere", path: candidate, entry, target };
  }
  for (const place of PLACES) {
    const dir = join(host.home, place);
    if (dirs.includes(dir) && (await host.files.isWritableDirectory(dir))) {
      return { kind: "place", dir };
    }
  }
  return {
    kind: "none",
    suggestedOnPath: dirs.includes(join(host.home, PLACES[0])),
  };
}

// 貼れば PATH に足せる行。フォルダに、二重引用符の中で展開される文字がなければ、読みやすい形にする。
function pathLine(dir: string): string {
  return /^[^"$`\\]+$/.test(dir)
    ? `export PATH="${dir}:$PATH"`
    : `export PATH=${shellWord(`${dir}:`)}"$PATH"`;
}

/**
 * `service install` の後に添える、`afkctl` が PATH にないことを知らせる1行。
 *
 * PATH の `afkctl` が、このチェックアウトのものなら、何も返さない。
 *
 * @param host 環境。
 * @returns 助言の1行。要らなければ undefined。
 */
export async function pathHint(host: ServiceHost): Promise<string | undefined> {
  const found = await inspectPathLink(host);
  if (found.kind === "linked") return undefined;
  const command = shellWord(launcherPath(host));
  return found.kind === "elsewhere"
    ? `PATH の afkctl は、別のチェックアウトのものです。${command} setup --check で、確かめられます。`
    : `afkctl が PATH にありません。${command} setup で、PATH に置けます。`;
}

function elsewhereOutcome(
  host: ServiceHost,
  found: Extract<PathLink, { readonly kind: "elsewhere" }>,
): Outcome {
  const own = shellWord(launcherPath(host));
  const what = {
    symlink:
      found.target === undefined
        ? "リンクです。リンク先が、ありません。"
        : `リンクです。リンク先は、${toOneLine(stripControl(found.target))} です。`,
    file: "ファイルです。",
    directory: "フォルダです。",
    other: "ファイルでも、フォルダでも、リンクでもありません。",
  }[found.entry];
  return {
    state: "needs",
    text: `別の afkctl が PATH にあります: ${toOneLine(found.path)}`,
    next: [
      what,
      "上書きしません。",
      ...(found.entry === "symlink" || found.entry === "file"
        ? [
            `このチェックアウトのものに替えるなら、先に外してください: rm ${shellWord(found.path)}`,
          ]
        : []),
      `外さずに使うときは、${own} を、パスを付けて呼んでください。`,
    ],
  };
}

function noPlaceOutcome(
  host: ServiceHost,
  found: Extract<PathLink, { readonly kind: "none" }>,
): Outcome {
  const dir = join(host.home, PLACES[0]);
  return {
    state: "needs",
    text: "afkctl が PATH になく、リンクを置けるフォルダもありません。",
    next: [
      "PATH にあるフォルダにリンクを置いてください。次の例は、~/.local/bin に置きます。",
      `mkdir -p ${shellWord(dir)}`,
      `ln -s ${shellWord(launcherPath(host))} ${shellWord(join(dir, "afkctl"))}`,
      ...(found.suggestedOnPath
        ? []
        : [
            "~/.local/bin が PATH になければ、シェルの設定（~/.zshrc など）に、次の行を足してください。",
            pathLine(dir),
          ]),
      "シェルの設定は、書き換えません。",
    ],
  };
}

/**
 * `afkctl` を PATH に置く。`check` なら、調べるだけで、何も置かない。
 *
 * 置くのは、ホームの下の `~/.local/bin`、なければ `~/.bun/bin` に、このチェックアウトの `bin/afkctl` へのリンクである。
 * ほかの `afkctl` がすでにあるときは、上書きせず、伝える。
 *
 * @param host 環境。
 * @param check 調べるだけにするか。
 * @returns 結果。
 */
export async function placeAfkctl(
  host: ServiceHost,
  check: boolean,
): Promise<Outcome> {
  const found = await inspectPathLink(host);
  switch (found.kind) {
    case "linked":
      return {
        state: "ok",
        text: `afkctl は、すでに PATH にあります: ${toOneLine(found.path)}`,
      };
    case "elsewhere":
      return elsewhereOutcome(host, found);
    case "none":
      return noPlaceOutcome(host, found);
    case "place": {
      const link = join(found.dir, "afkctl");
      const own = launcherPath(host);
      if (check) {
        return {
          state: "needs",
          text: `afkctl が PATH にありません。置き場所: ${toOneLine(link)}`,
          next: [`置くには、${shellWord(own)} setup を実行してください。`],
        };
      }
      try {
        await host.files.makeSymlink(own, link);
      } catch (error) {
        return {
          state: "needs",
          text: `リンクを置けませんでした: ${toOneLine(link)}`,
          next: [toOneLine(stripControl(String(error)))],
        };
      }
      return {
        state: "done",
        text: `afkctl を PATH に置きました: ${toOneLine(link)}`,
        next: [`${toOneLine(own)} へのリンクです。`],
      };
    }
  }
}
