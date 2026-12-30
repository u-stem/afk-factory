import { z } from "zod";

import type { SandboxUsageReader } from "@/server/application/ports/sandbox-usage-reader";
import {
  containerStateOf,
  type ContainerUsage,
  type SandboxUsage,
} from "@/server/domain/sandbox-usage";
import {
  stripControlCharacters,
  truncateText,
} from "@/server/domain/untrusted-text";
import {
  createSbxCall,
  type SbxOptions,
} from "@/server/infrastructure/sandbox/sbx-call";

// 読み出しを待つ時間の上限(ミリ秒)。ふつうは0.2秒ほどで終わる。画面が待つので、短くする。
const READ_LIMIT_MS = 10_000;

/** 返すコンテナの数の上限。 */
export const CONTAINER_LIMIT = 30;

// コンテナの名前の長さの上限(文字数)。
const NAME_LIMIT = 80;

// メモリと、コンテナの一覧と、動いているコンテナごとの値を、1行に1つずつ出す。
// `docker stats` は、CPU を比べるために2秒ほど待つので、待たない聞き方(`one-shot`)で API に聞く。
const READ_SCRIPT = `grep -E '^Mem(Total|Available):' /proc/meminfo
api() { curl -s --max-time 5 --unix-socket /var/run/docker.sock "http://docker$1"; echo; }
api '/containers/json?all=true'
docker ps -q | while read -r id; do api "/containers/$id/stats?stream=false&one-shot=true"; done`;

// Docker の API の答えのうち、使う所だけを読む。形は、Docker Engine の API で、sbx 0.57.0 の VM の中で確かめた。
const containersShape = z.array(
  z.object({
    Id: z.string(),
    Names: z.array(z.string()),
    State: z.string(),
    Status: z.string(),
    Labels: z.record(z.string(), z.string()).nullish(),
    Health: z.object({ Status: z.string() }).nullish(),
  }),
);
const statsShape = z.object({
  id: z.string(),
  memory_stats: z.object({
    usage: z.number(),
    stats: z.object({ inactive_file: z.number().optional() }).optional(),
  }),
});

function parseLine(line: string): unknown {
  try {
    return JSON.parse(line);
  } catch {
    return undefined;
  }
}

// `/proc/meminfo` の1行(`MemTotal:  2054208 kB`)の値を、バイトで返す。
function memoryLineOf(lines: readonly string[], key: string) {
  const line = lines.find((one) => one.startsWith(`${key}:`));
  const kilobytes = Number(line?.match(/\d+/)?.[0] ?? Number.NaN);
  return Number.isNaN(kilobytes) ? undefined : kilobytes * 1024;
}

function memoryOf(lines: readonly string[]): SandboxUsage["memory"] {
  const total = memoryLineOf(lines, "MemTotal");
  const available = memoryLineOf(lines, "MemAvailable");
  return total === undefined || available === undefined
    ? null
    : { used: total - available, total };
}

function nameOf(container: z.infer<typeof containersShape>[number]): string {
  const name =
    container.Labels?.["com.docker.compose.service"] ??
    container.Names[0]?.replace(/^\//, "") ??
    container.Id.slice(0, 12);
  const oneLine = stripControlCharacters(name).replaceAll(/\s+/g, " ");
  return truncateText(oneLine, NAME_LIMIT, "start").text;
}

/**
 * VM の中で読んだ出力を、様子にする。
 *
 * @param text `READ_SCRIPT` の標準出力。
 * @returns 様子。読めなかった欄は null にする。
 */
export function parseSandboxUsage(text: string): SandboxUsage {
  const lines = text.split("\n");
  const answers = lines.map(parseLine);
  const listed = answers
    .map((answer) => containersShape.safeParse(answer).data)
    .find((found) => found !== undefined);
  // `docker stats` と同じく、いつでも空けられるファイルの控えは、使っている分に数えない。
  const memory = new Map(
    answers.flatMap((answer) => {
      const stats = statsShape.safeParse(answer).data;
      if (stats === undefined) return [];
      const { usage, stats: detail } = stats.memory_stats;
      return [[stats.id, usage - (detail?.inactive_file ?? 0)] as const];
    }),
  );
  const containers = listed
    ?.map((container): ContainerUsage => {
      const exitCode = container.Status.match(/^Exited \((\d+)\)/)?.[1];
      return {
        name: nameOf(container),
        state: containerStateOf({
          state: container.State,
          health: container.Health?.Status ?? null,
          exitCode: exitCode === undefined ? null : Number(exitCode),
        }),
        memoryBytes: memory.get(container.Id) ?? null,
      };
    })
    .toSorted((a, b) => a.name.localeCompare(b.name));
  return {
    memory: memoryOf(lines),
    containers: containers?.slice(0, CONTAINER_LIMIT) ?? null,
    omittedContainers: Math.max((containers?.length ?? 0) - CONTAINER_LIMIT, 0),
  };
}

/**
 * VM の中でコマンドを流して読む `SandboxUsageReader` を作る。
 *
 * @param options `sbx` を呼ぶのに要るもの。
 */
export function createSbxUsageReader(options: SbxOptions): SandboxUsageReader {
  const call = createSbxCall(options);
  return {
    async read(name) {
      const answer = await call(
        ["exec", "--no-progress", name, "sh", "-c", READ_SCRIPT],
        { limitMs: READ_LIMIT_MS },
      );
      return answer.ok ? parseSandboxUsage(answer.stdout) : undefined;
    },
  };
}
