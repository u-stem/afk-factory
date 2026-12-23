/**
 * 図を描く Web Worker の入口。
 *
 * `server/presentation/diagram-routes.ts` が、Mermaid と一緒に1つのファイルに包み、`/diagram-worker.js` で配る。
 * 画面のファイルからは import しない。import すると、図のない画面でも、Mermaid を読み込むため。
 * 別のスレッドで描くのは、重い図や壊れた図で、画面を止めないためである。
 */

import { renderDiagram } from "@/client/diagram/render-diagram";
import type {
  DiagramReply,
  DiagramRequest,
} from "@/client/lib/diagram-message";

// Worker の global は DOM の型にない。使うものだけ、型を書く。
declare const self: {
  postMessage(message: DiagramReply): void;
  addEventListener(
    type: "message",
    listener: (event: { readonly data: DiagramRequest }) => void,
  ): void;
};

self.addEventListener("message", ({ data }) => {
  void renderDiagram(data.source, data.availableWidth)
    .catch(() => null)
    .then((drawing) => self.postMessage({ id: data.id, drawing }));
});
