import { z } from "zod";

import type { SandboxTool } from "@/server/application/ports/sandbox-tool";
import {
  createSbxCall,
  type SbxOptions,
} from "@/server/infrastructure/sandbox/sbx-call";

// 1つの読み出しを待つ時間の上限(ミリ秒)。画面が待つので、短くする。
const READ_LIMIT_MS = 10_000;

// `sbx version --json` と `sbx df --json` のうち、使う所だけを読む。形は、sbx 0.57.0 で確かめた。
const versionShape = z.object({
  client: z.object({ version: z.string().regex(/^v?\d+\.\d+\.\d+/) }),
});
const sizedShape = z.array(z.object({ name: z.string(), size: z.number() }));
const diskShape = z.object({
  summaries: z.array(z.object({ size: z.number() })),
  containers: sizedShape,
  volumes: sizedShape,
});

// VM の中の Docker の置き場は、VM の名前にこれを付けた名前のボリュームである。
const DOCKER_VOLUME_SUFFIX = "-docker";

function parseWith<T>(shape: z.ZodType<T>, text: string): T | undefined {
  try {
    return shape.safeParse(JSON.parse(text)).data;
  } catch {
    return undefined;
  }
}

/**
 * `sbx` に聞く `SandboxTool` を作る。
 *
 * @param options `sbx` を呼ぶのに要るもの。
 */
export function createSbxTool(options: SbxOptions): SandboxTool {
  const call = createSbxCall(options);
  return {
    async version() {
      const answer = await call(["version", "--json"], {
        limitMs: READ_LIMIT_MS,
      });
      if (!answer.ok) {
        return { installed: answer.reason !== "not_installed", version: null };
      }
      const found = parseWith(versionShape, answer.stdout);
      return {
        installed: true,
        version: found?.client.version.replace(/^v/, "") ?? null,
      };
    },
    async disk() {
      const answer = await call(["df", "--json"], { limitMs: READ_LIMIT_MS });
      const found = answer.ok ? parseWith(diskShape, answer.stdout) : undefined;
      if (found === undefined) return undefined;
      const volumes = new Map(found.volumes.map((one) => [one.name, one.size]));
      return {
        totalBytes: found.summaries.reduce((sum, { size }) => sum + size, 0),
        bytesByName: new Map(
          found.containers.map(({ name, size }) => [
            name,
            size + (volumes.get(`${name}${DOCKER_VOLUME_SUFFIX}`) ?? 0),
          ]),
        ),
      };
    },
  };
}
