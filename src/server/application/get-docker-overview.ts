import type { DockerReadiness } from "@/server/application/ports/docker-readiness";
import type { RunRepository } from "@/server/application/ports/run-repository";
import type { RunSandboxRecords } from "@/server/application/ports/run-sandbox-records";
import type {
  SandboxDisk,
  SandboxTool,
} from "@/server/application/ports/sandbox-tool";
import {
  readRunSandboxStatus,
  type RunSandboxReads,
  type RunSandboxStatus,
} from "@/server/application/run-sandbox-status";
import { workTreeOwnerId } from "@/server/domain/run";
import { sandboxNameOf } from "@/server/domain/run-place";
import type { DockerProblem } from "@/server/domain/start-blocker";
import type { WorkItem } from "@/server/domain/work-item";

/** 実行が使う VM の1台。 */
type SandboxOfWorkItem = {
  /** 作業のフォルダを持つ実行の ID。1つのタスクに、やり直す前の VM が残っていることもあるので、VM はこれで見分ける。 */
  readonly id: string;
  readonly workItem: Pick<WorkItem, "id" | "number" | "title">;
  /** 今の様子。読めなければ null。 */
  readonly sandbox: RunSandboxStatus | null;
  /** 使っているディスク(バイト)。読めないか、まだ作っていなければ null。 */
  readonly diskBytes: number | null;
};

/** Docker を使う作業の、準備と VM の様子。 */
type DockerOverview = {
  /** VM を動かす道具が入っているか。入っていなければ、ほかの欄は、読まずに空にする。 */
  readonly installed: boolean;
  /** 道具の版。読めなければ null。 */
  readonly version: string | null;
  /** 足りない準備。足りていれば null。 */
  readonly problem: DockerProblem | null;
  /** 実行が使う VM。控えの順。 */
  readonly sandboxes: readonly SandboxOfWorkItem[];
  /** ひな形なども合わせて、道具が使っているディスク(バイト)。読めなければ null。 */
  readonly diskBytes: number | null;
};

/** Docker を使う作業の、準備と VM の様子を読む。 */
export type GetDockerOverview = () => Promise<DockerOverview>;

/**
 * Docker を使う作業の、準備と VM の様子を読むユースケースを作る。
 *
 * 人がページを開いている間と、`afktory setup` の間だけ呼ぶ。1回に、道具を何度か動かすためである。
 * VM は、控えのあるものだけを返す。ほかの VM は、利用者か、別のサーバーのものかもしれないためである。
 *
 * @param deps 道具と準備の読み口、タスクと実行の保存先、VM を読むもの。`docker` は、VM を使わないサーバーでは undefined。
 */
export function createGetDockerOverview(deps: {
  readonly workItems: {
    readonly findById: (
      id: string,
    ) => Pick<WorkItem, "id" | "number" | "title" | "status"> | undefined;
  };
  readonly runs: Pick<RunRepository, "findById" | "listLatest">;
  readonly docker:
    | (RunSandboxReads & {
        readonly tool: SandboxTool;
        readonly readiness: DockerReadiness;
        readonly records: Pick<RunSandboxRecords, "list">;
      })
    | undefined;
}): GetDockerOverview {
  const { docker } = deps;

  // `listed` は、読み始めている VM の一覧。VM ごとに読み直さず、分け合う。
  async function sandboxOf(
    reads: RunSandboxReads,
    ownerId: string,
    disk: SandboxDisk | undefined,
    listed: ReturnType<RunSandboxReads["sandbox"]["list"]>,
  ): Promise<readonly SandboxOfWorkItem[]> {
    const run = deps.runs.findById(ownerId);
    const item = run && deps.workItems.findById(run.workItemId);
    if (item === undefined) return [];
    // やり直す前の VM は、タスクが進行中でも、もう使わない。
    const working = () => {
      const latest = deps.runs.listLatest([item.id]).get(item.id);
      return (
        deps.workItems.findById(item.id)?.status === "running" &&
        latest !== undefined &&
        workTreeOwnerId(latest) === ownerId
      );
    };
    const status = await readRunSandboxStatus(reads, ownerId, working, listed);
    if (status === null) return [];
    const sandbox = status === "unreadable" ? null : status;
    const { id, number, title } = item;
    const diskBytes = disk?.bytesByName.get(sandboxNameOf(ownerId)) ?? null;
    const workItem = { id, number, title };
    return [{ id: ownerId, workItem, sandbox, diskBytes }];
  }

  return async () => {
    const tool = await docker?.tool.version();
    if (docker === undefined || tool?.installed !== true) {
      return {
        installed: false,
        version: null,
        problem: "docker_not_ready",
        sandboxes: [],
        diskBytes: null,
      };
    }
    const ownerIds = docker.records.list();
    // 準備の答えを待たずに、同時に読む。足りない準備があっても、VM の様子は読めることがある。
    const listed =
      ownerIds.length === 0 ? Promise.resolve([]) : docker.sandbox.list();
    const [problem, disk] = await Promise.all([
      docker.readiness.read(),
      docker.tool.disk(),
    ]);
    const sandboxes = await Promise.all(
      ownerIds.map((id) => sandboxOf(docker, id, disk, listed)),
    );
    return {
      ...tool,
      problem,
      sandboxes: sandboxes.flat(),
      diskBytes: disk?.totalBytes ?? null,
    };
  };
}
