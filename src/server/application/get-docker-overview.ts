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
import { sandboxNameOf } from "@/server/domain/run-place";
import type { DockerProblem } from "@/server/domain/start-blocker";
import type { WorkItem } from "@/server/domain/work-item";

/** 実行が使う VM の1台。 */
type SandboxOfWorkItem = {
  readonly workItem: Pick<WorkItem, "id" | "number" | "title">;
  /** 今の様子。読めなければ null。 */
  readonly sandbox: RunSandboxStatus | null;
  /** 使っているディスク(バイト)。読めないか、まだ作っていなければ null。 */
  readonly diskBytes: number | null;
};

/** Docker を使う作業の、準備と VM の様子。 */
type DockerOverview = {
  /** VM を動かす道具の版。道具がないか、読めなければ null で、ほかの欄も、読まずに空にする。 */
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
 * 人がページを開いている間だけ呼ぶ。1回に、道具を何度か動かすためである。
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
  readonly runs: Pick<RunRepository, "findById">;
  readonly docker:
    | (RunSandboxReads & {
        readonly tool: SandboxTool;
        readonly readiness: DockerReadiness;
        readonly records: Pick<RunSandboxRecords, "list">;
      })
    | undefined;
}): GetDockerOverview {
  const { docker } = deps;

  async function sandboxOf(
    reads: RunSandboxReads,
    ownerId: string,
    disk: SandboxDisk | undefined,
  ): Promise<readonly SandboxOfWorkItem[]> {
    const run = deps.runs.findById(ownerId);
    const item = run && deps.workItems.findById(run.workItemId);
    if (item === undefined) return [];
    const working = () =>
      deps.workItems.findById(item.id)?.status === "running";
    const status = await readRunSandboxStatus(reads, ownerId, working);
    if (status === null) return [];
    const sandbox = status === "unreadable" ? null : status;
    const { id, number, title } = item;
    const diskBytes = disk?.bytesByName.get(sandboxNameOf(ownerId)) ?? null;
    return [{ workItem: { id, number, title }, sandbox, diskBytes }];
  }

  return async () => {
    const version = await docker?.tool.version();
    if (docker === undefined || version === undefined) {
      return {
        version: null,
        problem: "docker_not_ready",
        sandboxes: [],
        diskBytes: null,
      };
    }
    const [problem, disk] = await Promise.all([
      docker.readiness.read(),
      docker.tool.disk(),
    ]);
    const sandboxes = await Promise.all(
      docker.records.list().map((id) => sandboxOf(docker, id, disk)),
    );
    return {
      version,
      problem,
      sandboxes: sandboxes.flat(),
      diskBytes: disk?.totalBytes ?? null,
    };
  };
}
