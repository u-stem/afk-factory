import { useId } from "react";

import { Phrases } from "@/client/components/phrases";
import type { Run } from "@/client/features/work-items/api/work-items-api";
import { failureOutput } from "@/client/features/work-items/lib/failure-output";
import { FAILURE_LABELS } from "@/client/features/work-items/lib/run-labels";

/**
 * 失敗した実行の詳細。理由の文、通らなかった検証の名前、出力の末尾を出す。
 *
 * 出力の末尾は長いので、本文の列に置く。属性の欄は幅が狭いため。
 * 出力の末尾は折り返さず、箱の中で横に流す。高さにも上限を付け、超えた分は縦に流す。
 * 通らなかった検証が何も出力しなかったときは、空の箱の代わりに、そのことを文で出す(`failureOutput`)。
 */
export function FailureDetails({
  run,
}: {
  run: Pick<Run, "failureKind" | "failedCheck" | "failureDetail">;
}) {
  const headingId = useId();
  const output = failureOutput(run);
  return (
    <section aria-labelledby={headingId} className="mt-10">
      <h2
        id={headingId}
        className="text-[13px] font-semibold text-muted-foreground"
      >
        失敗の詳細
      </h2>
      {run.failureKind !== null && (
        <p className="mt-2.5 text-[15px] text-pretty">
          <Phrases text={FAILURE_LABELS[run.failureKind]} />
        </p>
      )}
      {run.failedCheck !== null && (
        <dl className="mt-2.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[13px]">
          <dt className="text-muted-foreground">通らなかった検証</dt>
          <dd className="min-w-0">
            <code className="rounded-sm bg-muted px-1.5 py-0.5 font-mono break-all">
              {run.failedCheck}
            </code>
          </dd>
        </dl>
      )}
      {output === "no_output" && (
        <p className="mt-3 text-[13px] text-pretty text-muted-foreground">
          <Phrases text="検証は何も出力しませんでした。" />
        </p>
      )}
      {output !== null && output !== "no_output" && (
        <pre className="mt-3 max-h-80 overflow-auto rounded-lg border border-border bg-muted/40 p-3 font-mono text-xs leading-relaxed">
          <code>{output.output}</code>
        </pre>
      )}
    </section>
  );
}
