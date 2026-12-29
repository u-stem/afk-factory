/**
 * 試し: ブラウザの内部の記録を取り、固まったときに、終わっていない処理を書き出す。マージしない。
 */

import { mkdir, writeFile } from "node:fs/promises";

import type { Browser } from "@playwright/test";

const CATEGORIES = [
  "toplevel",
  "base",
  "cc",
  "blink",
  "viz",
  "gpu",
  "input",
  "ui",
  "accessibility",
  "renderer.scheduler",
  "sequence_manager",
  "mojom",
  "v8",
  "devtools.timeline",
  "disabled-by-default-devtools.timeline",
  "disabled-by-default-cc.debug.scheduler",
];

type TraceEvent = {
  name: string;
  ph: string;
  pid: number;
  tid: number;
  ts: number;
  dur?: number;
  args?: unknown;
};

/** 記録を始める。 */
export async function startTrace(browser: Browser): Promise<void> {
  await browser.startTracing(undefined, { categories: CATEGORIES });
}

function openEvents(events: readonly TraceEvent[]): TraceEvent[] {
  const open: TraceEvent[] = [];
  for (const event of events) {
    if (event.ph === "B") open.push(event);
    else if (event.ph === "E") open.pop();
    else if (event.ph === "X" && event.dur === undefined) open.push(event);
  }
  return open;
}

/** 記録を終え、レンダラーの主なスレッドごとに、終わっていない処理と、最後の処理を書き出す。 */
export async function reportTrace(
  browser: Browser,
  file: string,
  say: (text: string) => void,
): Promise<void> {
  const buffer = await browser.stopTracing();
  await mkdir("test-results/hang", { recursive: true });
  await writeFile(`test-results/hang/${file}.json`, buffer);
  const { traceEvents }: { traceEvents: TraceEvent[] } = JSON.parse(
    buffer.toString("utf8"),
  );
  const end = Math.max(...traceEvents.slice(-2000).map(({ ts }) => ts));
  const names = traceEvents.filter(({ name }) => name === "thread_name");
  say(`trace: ${traceEvents.length} events, saved as ${file}.json`);
  for (const { pid, tid, args } of names) {
    const thread = JSON.stringify(args);
    if (!/CrRendererMain|Compositor|VizCompositor|CrGpuMain/.test(thread))
      continue;
    const own = traceEvents
      .filter(
        (event) =>
          event.pid === pid && event.tid === tid && /^[BEXI]$/.test(event.ph),
      )
      .sort((a, b) => a.ts - b.ts);
    const line = (event: TraceEvent) =>
      `${((event.ts - end) / 1000).toFixed(1)}ms ${event.ph} ${event.name} dur=${event.dur === undefined ? "none" : (event.dur / 1000).toFixed(1)} ${JSON.stringify(event.args ?? {}).slice(0, 160)}`;
    say(`trace ${pid}/${tid} ${thread} events=${own.length}`);
    for (const event of openEvents(own).slice(-12)) say(`open ${line(event)}`);
    for (const event of own.slice(-25)) say(`last ${line(event)}`);
  }
}
