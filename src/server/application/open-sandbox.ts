import type { Clock } from "@/server/application/ports/clock";
import type { CommandRunner } from "@/server/application/ports/command-runner";
import type { GitWorkspace } from "@/server/application/ports/git-workspace";
import type { RunFolders } from "@/server/application/ports/run-folders";
import type { Run } from "@/server/application/ports/run-repository";
import type {
  RunSandbox,
  SandboxOutcome,
  SandboxSpec,
} from "@/server/application/ports/run-sandbox";
import type { RunSandboxRecords } from "@/server/application/ports/run-sandbox-records";
import type { SandboxTemplates } from "@/server/application/ports/sandbox-templates";
import { workTreeOwnerId } from "@/server/domain/run";
import { type RunPlace, sandboxNameOf } from "@/server/domain/run-place";

/** 開く VM。 */
export type SandboxRequest = {
  readonly run: Pick<
    Run,
    "id" | "originRunId" | "continuesRunId" | "repository"
  >;
  /**
   * 残っている VM の扱い。
   *
   * - `new`: 残っていても消して、新しく作る
   * - `reuse`: 残っていれば使い、なければ新しく作る
   * - `resume`: 残っているものだけを使う。続ける会話の記録が、その中にしかないため
   */
  readonly mode: "new" | "reuse" | "resume";
  /** 止める合図。VM を作るコマンドを、途中でやめるのに使う。 */
  readonly signal: AbortSignal;
};

/** 開いた結果。`made` は、新しく作ったか。作ったときは、準備のコマンド(`setup`)を流し直す。 */
export type OpenedSandbox =
  | { readonly ok: true; readonly place: RunPlace; readonly made: boolean }
  | { readonly ok: false; readonly detail: string };

export type OpenSandbox = (request: SandboxRequest) => Promise<OpenedSandbox>;

// コミットの作者を、VM の中の git に入れる。値は、引用符の要らない環境変数で渡す。
const SET_AUTHOR =
  'git config --global user.name "$AUTHOR_NAME" && git config --global user.email "$AUTHOR_EMAIL"';
const SET_AUTHOR_TIMEOUT_MS = 60_000;

const detailOf = (outcome: Extract<SandboxOutcome, { readonly ok: false }>) =>
  `${outcome.reason}: ${outcome.output}`.trim();

/**
 * 実行を閉じ込める VM を開くユースケースを作る。
 *
 * VM は、作業のフォルダを持つ実行ごとに1台で、続きの実行と修正の実行も同じ名前を使う(`sandboxNameOf`)。
 * 見せるのは、その実行の場所(`runs/<ID>/`)と、リポジトリの複製である。どちらにも、コミットや録画が書かれる。
 * 続きの実行と修正の実行は、自分の実行の場所も持つので、開いた後に足して見せる。
 *
 * 残っている VM は、いつも1度止めてから起こす。サーバーが強制終了した後は、前のコマンドが中で動き続けているためである。
 * VM の片付け(`createTendSandboxes`)と同じ錠を通し、開いている途中の VM を、片付けさせない。
 * 作る前に控えるので、途中でサーバーが終わっても、残った VM は後で片付く。
 *
 * @param deps VM を操作する ports、ひな形、VM の控え、VM の名前ごとに仕事を1つずつ流す錠、作者を入れるコマンド、作者の読み口、実行の場所、時刻の ports。
 * @returns VM を開く関数。投げない。
 */
export function createOpenSandbox(deps: {
  readonly sandbox: Pick<
    RunSandbox,
    "list" | "create" | "start" | "stop" | "remove" | "mount"
  >;
  readonly templates: Pick<SandboxTemplates, "prepare">;
  readonly records: Pick<RunSandboxRecords, "add">;
  readonly turn: <T>(name: string, task: () => Promise<T>) => Promise<T>;
  readonly commands: CommandRunner;
  readonly git: Pick<GitWorkspace, "readIdentity">;
  readonly folders: Pick<RunFolders, "create">;
  readonly clock: Clock;
  /** リポジトリの複製の絶対パス。 */
  readonly clonePath: (repository: string) => string;
  /** 1台に割り当てる大きさ。同時に動かす数の設定で変わるので、作るときに読む。 */
  readonly size: () => Pick<SandboxSpec, "cpus" | "memoryMib">;
  /** VM から届いてよい、このサーバーのポート。待ち受けを始めた後に決まるので、開くときに読む。 */
  readonly hostPort: () => number;
}): OpenSandbox {
  const { sandbox } = deps;

  // 新しい VM を作り、作者を入れる。
  async function make(
    name: string,
    ownerId: string,
    { run, signal }: SandboxRequest,
  ): Promise<string | undefined> {
    const author = await deps.git.readIdentity();
    const removed = await sandbox.remove(name);
    if (!removed.ok) return detailOf(removed);
    deps.records.add(ownerId, deps.clock.now());
    const prepared = await deps.templates.prepare();
    if (!prepared.ok) return detailOf(prepared);
    const folder = await deps.folders.create(ownerId);
    const made = await sandbox.create({
      name,
      mounts: [
        { path: folder, readOnly: false },
        { path: deps.clonePath(run.repository), readOnly: false },
      ],
      ...deps.size(),
      template: prepared.template,
      hostPort: deps.hostPort(),
    });
    if (!made.ok) return detailOf(made);
    const set = await deps.commands.run(
      folder,
      SET_AUTHOR,
      SET_AUTHOR_TIMEOUT_MS,
      signal,
      {
        place: { kind: "sandbox", name },
        env: { AUTHOR_NAME: author.name, AUTHOR_EMAIL: author.email },
      },
    );
    return set.ok ? undefined : set.output;
  }

  // 残っている VM を、止めてから起こす。
  async function restart(name: string): Promise<string | undefined> {
    for (const step of [sandbox.stop, sandbox.start]) {
      const outcome = await step(name);
      if (!outcome.ok) return detailOf(outcome);
    }
    return undefined;
  }

  async function open(request: SandboxRequest): Promise<OpenedSandbox> {
    const { run, mode } = request;
    const ownerId = workTreeOwnerId(run);
    const name = sandboxNameOf(ownerId);
    const sandboxes = await sandbox.list();
    if (sandboxes === undefined) {
      return { ok: false, detail: "the list of sandboxes could not be read" };
    }
    const kept = mode !== "new" && sandboxes.some((one) => one.name === name);
    if (!kept && mode === "resume") {
      return {
        ok: false,
        detail: `the sandbox ${name} is gone, so the session in it cannot continue`,
      };
    }
    const problem = kept
      ? await restart(name)
      : await make(name, ownerId, request);
    if (problem !== undefined) return { ok: false, detail: problem };
    if (run.id !== ownerId) {
      const path = await deps.folders.create(run.id);
      const shown = await sandbox.mount(name, { path, readOnly: false });
      if (!shown.ok) return { ok: false, detail: detailOf(shown) };
    }
    return { ok: true, place: { kind: "sandbox", name }, made: !kept };
  }

  return (request) =>
    deps.turn(sandboxNameOf(workTreeOwnerId(request.run)), async () => {
      try {
        return await open(request);
      } catch (error) {
        return { ok: false, detail: String(error) };
      }
    });
}
