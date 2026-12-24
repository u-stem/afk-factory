/** 図を描く Web Worker のファイルのパス。`server/presentation/diagram-routes.ts` が配るパスと揃える。 */
export const DIAGRAM_WORKER_PATH = "/diagram-worker.js";

/** 描いた図。明るい配色と暗い配色の SVG と、大きさ(px)。 */
export type DiagramDrawing = {
  readonly light: string;
  readonly dark: string;
  readonly width: number;
  readonly height: number;
};

/** 画面から Web Worker への、図の頼み。 */
export type DiagramRequest = {
  readonly id: number;
  readonly source: string;
  readonly availableWidth: number;
};

/** Web Worker から画面への答え。描けなければ、`drawing` は null。 */
export type DiagramReply = {
  readonly id: number;
  readonly drawing: DiagramDrawing | null;
};
