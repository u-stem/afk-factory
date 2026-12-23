import {
  DIAGRAM_WORKER_PATH,
  type DiagramDrawing,
  type DiagramReply,
  type DiagramRequest,
} from "@/client/lib/diagram-message";

/** 図を描くスレッド。`Worker` のうち、使う分だけを書く。 */
export type DiagramWorker = {
  postMessage(request: DiagramRequest): void;
  terminate(): void;
};

/** スレッドからの知らせの受け口。 */
export type DiagramWorkerListener = {
  readonly onReply: (reply: DiagramReply) => void;
  /** スレッドを起こせなかったか、中で例外が出たとき。 */
  readonly onError: () => void;
};

/** 図を描くもの。 */
export type DiagramDrawer = {
  /**
   * 描き終えた図を、待たずに返す。
   *
   * @returns 図。描けないと分かっていれば null、まだ描いていなければ undefined。
   */
  readonly peek: (
    source: string,
    width: number,
  ) => DiagramDrawing | null | undefined;
  /**
   * 図を描く。同じ図は、1回だけ描く。
   *
   * @returns 図。描けないか、時間切れなら null。
   */
  readonly draw: (
    source: string,
    width: number,
  ) => Promise<DiagramDrawing | null>;
};

/**
 * 1枚の図を待つ時間の上限(ミリ秒)。過ぎたら、スレッドごと止めて、元の文字を出す。
 *
 * 最初の1枚は、サーバーが道具を包む時間と、道具を読む時間を含む。
 */
const DRAW_TIMEOUT_MS = 10_000;

// 覚えておく図の枚数。開き直した節と、戻った画面で、描き直して高さが飛ばないようにする。
const MAX_REMEMBERED = 100;

type Job = {
  readonly key: string;
  readonly source: string;
  readonly width: number;
  readonly promise: Promise<DiagramDrawing | null>;
  readonly resolve: (drawing: DiagramDrawing | null) => void;
};

/**
 * 図を、1枚ずつ、別のスレッドで描くものを作る。
 *
 * スレッドは、最初の図のときに起こし、使い回す。図のない画面では、起こさない。
 * 時間切れか、スレッドの誤りでは、スレッドを捨て、その図だけを描けなかったことにする。次の図は、新しいスレッドで描く。
 * 描けなかったことも覚える。同じ文を、開くたびに描き直さないため。
 * ただし、スレッドの誤りと、スレッドの最初の1枚の時間切れは、覚えない。サーバーが止まっているか忙しくて、道具を読めなかっただけのことがあるため。
 *
 * @param options `openWorker` はスレッドを起こす関数。`timeoutMs` は、1枚を待つ上限(ミリ秒)。
 */
export function createDiagramDrawer({
  openWorker,
  timeoutMs = DRAW_TIMEOUT_MS,
}: {
  readonly openWorker: (listener: DiagramWorkerListener) => DiagramWorker;
  readonly timeoutMs?: number;
}): DiagramDrawer {
  const drawn = new Map<string, DiagramDrawing | null>();
  const jobs = new Map<string, Job>();
  let worker: DiagramWorker | undefined;
  // 今のスレッドが、1回でも答えたか。答えていれば、道具は読み終えている。
  let answered = false;
  let current: { readonly id: number; readonly job: Job } | undefined;
  let nextId = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;

  const remember = (key: string, drawing: DiagramDrawing | null) => {
    drawn.set(key, drawing);
    // Map は入れた順に並ぶので、先頭が最も古い。
    const [oldest] = drawn.keys();
    if (drawn.size > MAX_REMEMBERED && oldest !== undefined) {
      drawn.delete(oldest);
    }
  };
  const settle = (drawing: DiagramDrawing | null, remembered: boolean) => {
    if (current === undefined) return;
    const { job } = current;
    clearTimeout(timer);
    current = undefined;
    jobs.delete(job.key);
    if (remembered) remember(job.key, drawing);
    job.resolve(drawing);
    drawNext();
  };
  const discardWorker = (remembered: boolean) => {
    worker?.terminate();
    worker = undefined;
    settle(null, remembered);
  };
  const readyWorker = (): DiagramWorker => {
    if (worker !== undefined) return worker;
    const opened = openWorker({
      onReply: ({ id, drawing }) => {
        if (id !== current?.id) return;
        answered = true;
        settle(drawing, true);
      },
      onError: () => {
        if (opened === worker) discardWorker(false);
      },
    });
    worker = opened;
    answered = false;
    return opened;
  };
  const drawNext = () => {
    if (current !== undefined) return;
    const [job] = jobs.values();
    if (job === undefined) return;
    current = { id: nextId++, job };
    timer = setTimeout(() => discardWorker(answered), timeoutMs);
    readyWorker().postMessage({
      id: current.id,
      source: job.source,
      availableWidth: job.width,
    });
  };

  const keyOf = (source: string, width: number) => `${width}\n${source}`;
  return {
    peek: (source, width) => drawn.get(keyOf(source, width)),
    draw: (source, width) => {
      const key = keyOf(source, width);
      const known = drawn.get(key);
      if (known !== undefined) return Promise.resolve(known);
      const waiting = jobs.get(key);
      if (waiting !== undefined) return waiting.promise;
      const { promise, resolve } =
        Promise.withResolvers<DiagramDrawing | null>();
      jobs.set(key, { key, source, width, promise, resolve });
      drawNext();
      return promise;
    },
  };
}

/** 画面が使う、図を描くもの。スレッドと、描いた図を、画面のすべての場所で共有する。 */
export const diagramDrawer = createDiagramDrawer({
  openWorker: ({ onReply, onError }) => {
    const worker = new Worker(DIAGRAM_WORKER_PATH, { type: "module" });
    worker.addEventListener("message", (event: MessageEvent<DiagramReply>) =>
      onReply(event.data),
    );
    worker.addEventListener("error", onError);
    return worker;
  },
});
