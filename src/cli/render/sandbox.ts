import type { RunSandbox } from "@/cli/client";
import type { RenderEnv } from "@/cli/context";
import type { Safe } from "@/cli/lib/safe";
import { formatTable } from "@/cli/table";
import { formatByteSize } from "@/shared/byte-size";
import {
  CONTAINER_STATE_LABELS,
  containersNoteOf,
  SANDBOX_STATE_LABELS,
  sandboxMemoryText,
} from "@/shared/sandbox-text";

/**
 * `afktory show` の「VM」の節の行を作る。
 *
 * @param sandbox 今の実行が使う VM の様子。
 * @param env 幅と色。
 * @returns 見出しと、コンテナごとの行。
 */
export function sandboxLines(
  sandbox: Safe<RunSandbox>,
  env: RenderEnv,
): string[] {
  const { style } = env;
  const usage = sandbox.state === "running" ? sandbox.usage : null;
  const facts = [
    SANDBOX_STATE_LABELS[sandbox.state],
    ...(usage?.memory == null ? [] : [sandboxMemoryText(usage.memory)]),
  ].join(" · ");
  const heading = `${style.bold("VM")} ${style.dim(facts)}`;
  if (sandbox.state !== "running") return [heading];
  const note = containersNoteOf(usage);
  return [
    heading,
    ...formatTable(
      (usage?.containers ?? []).map(({ name, state, memoryBytes }) => ({
        cells: [
          { text: name },
          { text: CONTAINER_STATE_LABELS[state] },
          {
            text: memoryBytes === null ? "" : formatByteSize(memoryBytes),
            paint: style.dim,
          },
        ],
      })),
      {
        align: ["left", "left", "right"],
        flex: 0,
        indent: "  ",
        width: env.width,
      },
    ),
    ...(note === undefined ? [] : [`  ${style.dim(note)}`]),
  ];
}
