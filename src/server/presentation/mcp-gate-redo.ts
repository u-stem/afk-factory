/**
 * MCP の入口の、要件と設計と画面のモックアップのやり直し。
 *
 * 頼める条件は画面と同じで、読んだ版の指紋を送らせる。分類と理由は、`docs/development/entries.md` の「出す基準」にある。
 */
import type { CallToolResult } from "@modelcontextprotocol/server";

import type { GateDocument } from "@/server/domain/gate-document";
import type { ApiUseCases } from "@/server/presentation/api-use-cases";
import {
  type McpGate,
  redoDigestsOf,
} from "@/server/presentation/mcp-gate-view";
import { gateSentBack, success } from "@/server/presentation/mcp-results";
import {
  failure,
  NOT_FOUND,
  type ToolHost,
} from "@/server/presentation/mcp-tool-parts";

// 読んだ版が今の版で、その種類のやり直しを頼めるときだけ、送る指紋を添えて `run` を呼ぶ。
async function whenRedoable(
  { conflict }: ToolHost,
  id: string,
  gate: McpGate,
  kind: keyof ReturnType<typeof redoDigestsOf>,
  digest: string,
  run: (ofRedone: string) => Promise<CallToolResult>,
): Promise<CallToolResult> {
  if (gate.content.digest !== digest) return conflict(id, "document_changed");
  const ofRedone = redoDigestsOf(gate)[kind];
  return ofRedone === undefined ? conflict(id, "not_redoable") : run(ofRedone);
}

/**
 * 要件か設計を、注文を添えて書き直させる。
 *
 * @param useCases やり直しのユースケース。
 * @param host 呼び出しの扱い。
 * @param id タスクの ID。
 * @param gate 確認を待つ実行と文書。
 * @param input 読んだ版の指紋、注文、書き直す文書。文書を省くと、待っている文書である。
 * @returns ツールの結果。
 */
export function redoDocument(
  useCases: Pick<ApiUseCases, "redoGateDocument">,
  host: ToolHost,
  id: string,
  gate: McpGate,
  {
    digest,
    note,
    document = gate.document,
  }: {
    readonly digest: string;
    readonly note: string;
    readonly document?: GateDocument | undefined;
  },
): Promise<CallToolResult> {
  return whenRedoable(host, id, gate, document, digest, async (ofRedone) => {
    const result = await useCases.redoGateDocument(document, id, gate.run.id, {
      digest: ofRedone,
      note,
      entry: "mcp",
    });
    if (result.ok) {
      return success(gateSentBack, { ok: true, redone: document });
    }
    if (result.reason === "not_found") return failure(NOT_FOUND);
    if (result.reason === "invalid") return failure({ errors: result.errors });
    return host.conflict(
      id,
      result.reason === "unaffordable"
        ? `${document}_unaffordable`
        : result.reason,
    );
  });
}

/**
 * 画面のモックアップだけを、注文を添えて直させる。場所は指定しない。
 *
 * @param useCases 直しのユースケース。
 * @param host 呼び出しの扱い。
 * @param id タスクの ID。
 * @param gate 確認を待つ実行と文書。
 * @param input 読んだ版の指紋と、注文。
 * @returns ツールの結果。
 */
export function redoMockup(
  useCases: Pick<ApiUseCases, "redoMockup">,
  host: ToolHost,
  id: string,
  gate: McpGate,
  { digest, note }: { readonly digest: string; readonly note: string },
): Promise<CallToolResult> {
  return whenRedoable(host, id, gate, "mockup", digest, async (ofRedone) => {
    const result = await useCases.redoMockup(id, gate.run.id, {
      digest: ofRedone,
      note,
      entry: "mcp",
      places: [],
    });
    if (result.ok) {
      return success(gateSentBack, { ok: true, redone: "mockup" });
    }
    if (result.reason === "not_found") return failure(NOT_FOUND);
    if (result.reason === "invalid") return failure({ errors: result.errors });
    return host.conflict(id, result.reason);
  });
}
