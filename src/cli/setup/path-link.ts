import { join, resolve } from "node:path";

import { shellWord } from "@/cli/lib/shell";
import { stripControl, toOneLine } from "@/cli/lib/text";
import type { EntryKind, ServiceHost } from "@/cli/service/host";
import type { NextLine, Outcome } from "@/cli/setup/outcome";
import { COMMAND_NAME } from "@/shared/app-name";

// リンクを置く先。ホームの下の、この順で、最初に使えるものを選ぶ。
// PATH にあって、書き込めるフォルダだけを使う。mise の置き場所のような、ほかの道具のフォルダには置かない。
const PLACES = [".local/bin", ".bun/bin"] as const;

/** `PATH` の、`afktory` についての状態。 */
export type PathLink =
  | {
      /** PATH の `afktory` が、このチェックアウトのものに行き着く。 */
      readonly kind: "linked";
      readonly path: string;
    }
  | {
      /** PATH に、このチェックアウトのものでない `afktory` がある。 */
      readonly kind: "elsewhere";
      readonly path: string;
      readonly entry: EntryKind;
      /** リンクをたどった先。たどれなければ undefined。 */
      readonly target: string | undefined;
    }
  | {
      /** PATH になく、リンクを置くフォルダに、`afktory` という名前の、使えないものがある。 */
      readonly kind: "blocked";
      readonly path: string;
      readonly entry: EntryKind;
      /** リンクをたどった先。たどれなければ(壊れたリンク)undefined。 */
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
 * このチェックアウトの `bin/afktory` の絶対パス。
 *
 * @param host 環境。
 */
export function launcherPath(host: ServiceHost): string {
  return join(host.root, "bin", COMMAND_NAME);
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
 * PATH の `afktory` が、このチェックアウトのものかを調べる。何も書かない。
 *
 * PATH の順に探して、最初に見つかった、実行できる `afktory` だけを見る。シェルが呼ぶのは、それだからである。
 * 実行できないファイルと、フォルダと、壊れたリンクは、シェルと同じく、飛ばす。
 * リンクをたどった本当のパスが、このチェックアウトの `bin/afktory` と同じなら、このチェックアウトのものとする。
 * `bun link` の2段のリンクも、`ln -s` のリンクも、同じに扱える。
 * 見つからなければ、リンクを置けるフォルダを探す。そこに使えない `afktory` があれば、置けないと伝える。
 *
 * @param host 環境。
 */
export async function inspectPathLink(host: ServiceHost): Promise<PathLink> {
  const own = launcherPath(host);
  const ownReal = (await host.files.realPath(own)) ?? own;
  const dirs = pathDirs(host.env["PATH"]);
  for (const dir of dirs) {
    const candidate = join(dir, COMMAND_NAME);
    const entry = await host.files.entryKind(candidate);
    if (entry === undefined || !(await host.files.isExecutable(candidate))) {
      continue;
    }
    const target = await host.files.realPath(candidate);
    if (target === ownReal) return { kind: "linked", path: candidate };
    return { kind: "elsewhere", path: candidate, entry, target };
  }
  for (const place of PLACES) {
    const dir = join(host.home, place);
    if (!dirs.includes(dir) || !(await host.files.isWritableDirectory(dir))) {
      continue;
    }
    const path = join(dir, COMMAND_NAME);
    const entry = await host.files.entryKind(path);
    if (entry === undefined) return { kind: "place", dir };
    return {
      kind: "blocked",
      path,
      entry,
      target: await host.files.realPath(path),
    };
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
 * `service install` の後に添える、`afktory` が PATH にないことを知らせる1行。
 *
 * PATH の `afktory` が、このチェックアウトのものなら、何も返さない。
 *
 * @param host 環境。
 * @returns 助言の1行。要らなければ undefined。
 */
export async function pathHint(host: ServiceHost): Promise<string | undefined> {
  const found = await inspectPathLink(host);
  if (found.kind === "linked") return undefined;
  const command = shellWord(launcherPath(host));
  return found.kind === "elsewhere"
    ? `PATH の ${COMMAND_NAME} は、別のチェックアウトのものです。${command} setup --check で確認できます。`
    : `${COMMAND_NAME} が PATH にありません。${command} setup で、PATH に置けます。`;
}

const LABEL = "CLI";

function elsewhereOutcome(
  host: ServiceHost,
  found: Extract<PathLink, { readonly kind: "elsewhere" }>,
): Outcome {
  const own = shellWord(launcherPath(host));
  const path = shellWord(found.path);
  const what =
    found.entry === "symlink"
      ? `リンクです。リンク先は、${toOneLine(stripControl(found.target ?? found.path))} です。`
      : "ファイルです。";
  // リンクは、外しても、指す先を失わない。ファイルは、中身を失うので、外す手を案内せず、移す手を案内する。
  const replace: NextLine[] =
    found.entry === "symlink"
      ? [
          "このチェックアウトのものに替えるなら、先に外してください。",
          { command: `rm ${path}` },
        ]
      : [
          "このチェックアウトのものに替えるなら、先に別の名前へ移してください。",
          { command: `mv ${path} ${shellWord(`${found.path}.bak`)}` },
        ];
  return {
    state: "needs",
    label: LABEL,
    text: `別の ${COMMAND_NAME} が PATH にあります`,
    sub: toOneLine(found.path),
    next: [
      what,
      "上書きしません。",
      ...replace,
      `外さずに使うときは、${own} を、パスを付けて呼んでください。`,
    ],
  };
}

// リンクを置くフォルダにある、`afktory` という名前の使えないものを伝える。自動では、外さず、移さない。
function blockedOutcome(
  found: Extract<PathLink, { readonly kind: "blocked" }>,
): Outcome {
  const path = shellWord(found.path);
  const sub = toOneLine(found.path);
  const again = "そのあとで、もう一度実行してください。";
  if (found.entry === "symlink") {
    if (found.target === undefined) {
      return {
        state: "needs",
        label: LABEL,
        text: "壊れたリンクがあり、リンクを置けません",
        sub,
        next: [
          "リンク先がないので、外しても、困ることはありません。",
          "自動では、外しません。",
          "外してください。",
          { command: `rm ${path}` },
          again,
        ],
      };
    }
    return {
      state: "needs",
      label: LABEL,
      text: "実行できないものへのリンクがあり、リンクを置けません",
      sub,
      next: [
        `リンク先は、${toOneLine(stripControl(found.target))} です。`,
        "自動では、外しません。",
        "外すときは、次を実行してください。",
        { command: `rm ${path}` },
        again,
      ],
    };
  }
  return {
    state: "needs",
    label: LABEL,
    text: `${COMMAND_NAME} という実行できないものがあり、リンクを置けません`,
    sub,
    next: [
      found.entry === "directory"
        ? "フォルダです。"
        : "実行できないファイルです。",
      "自動では、動かしません。",
      ...(found.entry === "file"
        ? [
            "別の名前へ移してください。",
            { command: `mv ${path} ${shellWord(`${found.path}.bak`)}` },
          ]
        : ["別の場所へ移すか、外してください。"]),
      again,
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
    label: LABEL,
    text: "PATH になく、リンクを置けるフォルダもありません",
    next: [
      "PATH にあるフォルダにリンクを置いてください。次の例は、~/.local/bin に置きます。",
      { command: `mkdir -p ${shellWord(dir)}` },
      {
        command: `ln -s ${shellWord(launcherPath(host))} ${shellWord(join(dir, COMMAND_NAME))}`,
      },
      ...(found.suggestedOnPath
        ? []
        : [
            "~/.local/bin が PATH になければ、シェルの設定（~/.zshrc など）に、次の行を追加してください。",
            { command: pathLine(dir) },
          ]),
      "シェルの設定は、書き換えません。",
    ],
  };
}

/**
 * `afktory` を PATH に置く。`check` なら、調べるだけで、何も置かない。
 *
 * 置くのは、ホームの下の `~/.local/bin`、なければ `~/.bun/bin` に、このチェックアウトの `bin/afktory` へのリンクである。
 * ほかの `afktory` がすでにあるときは、上書きせず、伝える。
 *
 * @param host 環境。
 * @param check 調べるだけにするか。
 * @returns 結果。
 */
export async function placeCli(
  host: ServiceHost,
  check: boolean,
): Promise<Outcome> {
  const found = await inspectPathLink(host);
  switch (found.kind) {
    case "linked":
      return {
        state: "ok",
        label: LABEL,
        text: "PATH にあります",
        sub: toOneLine(found.path),
      };
    case "elsewhere":
      return elsewhereOutcome(host, found);
    case "blocked":
      return blockedOutcome(found);
    case "none":
      return noPlaceOutcome(host, found);
    case "place": {
      const link = join(found.dir, COMMAND_NAME);
      const own = launcherPath(host);
      if (check) {
        return {
          state: "needs",
          label: LABEL,
          text: "PATH にありません",
          next: [
            { label: "置き場所", path: toOneLine(link) },
            "置くには、次を実行してください。",
            { command: `${shellWord(own)} setup` },
          ],
        };
      }
      try {
        await host.files.makeSymlink(own, link);
      } catch (error) {
        return {
          state: "needs",
          label: LABEL,
          text: "リンクを置けませんでした",
          sub: toOneLine(link),
          next: [toOneLine(stripControl(String(error)))],
        };
      }
      return {
        state: "done",
        label: LABEL,
        text: "PATH に置きました",
        sub: toOneLine(link),
        next: [{ label: "リンク先", path: toOneLine(own) }],
      };
    }
  }
}
