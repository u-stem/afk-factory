/**
 * 試し: ページが固まったときに、どこで止まっているかを書き出す。マージしない。
 */

import { readdir, readFile } from "node:fs/promises";

import type { Page } from "@playwright/test";

import { reportTrace, startTrace } from "./hang-trace";

const POLL_MS = 2_000;
const SILENT_MS = 10_000;

function sleep(ms: number): Promise<"late"> {
  return new Promise((resolve) => {
    setTimeout(() => resolve("late"), ms);
  });
}

async function threadsOf(pid: number): Promise<string[]> {
  const root = `/proc/${pid}/task`;
  const ids = await readdir(root).catch(() => []);
  return Promise.all(
    ids.map(async (id) => {
      const read = (name: string) =>
        readFile(`${root}/${id}/${name}`, "utf8").catch(() => "?");
      const [comm, wchan, stat] = await Promise.all([
        read("comm"),
        read("wchan"),
        read("stat"),
      ]);
      const fields = stat.slice(stat.lastIndexOf(")") + 2).split(" ");
      return `${id} ${comm.trim()} state=${fields[0]} utime=${fields[11]} stime=${fields[12]} wchan=${wchan.trim()}`;
    }),
  );
}

/** ページの応答を見張り、固まったら、プロセスの様子と、JavaScript の止まっている所を書き出す。 */
export async function watchHang(
  page: Page,
  title: string,
  silentMs = SILENT_MS,
): Promise<() => Promise<void>> {
  const session = await page.context().newCDPSession(page);
  const browser = page.context().browser();
  const system = await browser?.newBrowserCDPSession();
  const say = (text: string) => console.log(`HANG ${title} | ${text}`);
  let stopped = false;
  const traces = process.env["HANG_TRACE"] === "1";
  let tracing = traces && browser !== null;
  let pausing = false;
  if (traces && browser !== null) await startTrace(browser);
  await session.send("Debugger.enable");
  if (title.includes("on purpose")) say(`browser ${browser?.version()}`);
  session.on("Debugger.paused", ({ callFrames }) => {
    if (pausing) {
      for (const { functionName, url, location } of callFrames.slice(0, 40)) {
        say(
          `js ${functionName || "(anonymous)"} ${url.slice(-60)}:${location.lineNumber + 1}:${location.columnNumber ?? 0}`,
        );
      }
    }
    void session.send("Debugger.resume").catch(() => undefined);
  });

  const report = async () => {
    say(`no answer for ${silentMs} ms at ${new Date().toISOString()}`);
    for (let sample = 0; sample < 2; sample++) {
      const info = await Promise.race([
        system?.send("SystemInfo.getProcessInfo"),
        sleep(3_000),
      ]);
      if (info === "late" || info === undefined) {
        say("the browser process does not answer either");
      } else {
        for (const { type, id, cpuTime } of info.processInfo) {
          say(`cpu#${sample} ${type} pid=${id} cpuTime=${cpuTime.toFixed(2)}`);
          if (type !== "renderer" && type !== "GPU") continue;
          for (const line of await threadsOf(id)) {
            say(`thread#${sample} ${type} ${line}`);
          }
        }
      }
      await sleep(2_000);
    }
    if (traces && browser !== null) {
      tracing = false;
      const file = `${title.replaceAll(/[^a-z]+/gi, "-").slice(0, 40)}-${Date.now()}`;
      const done = await Promise.race([
        reportTrace(browser, file, say).then(() => "done" as const),
        sleep(60_000),
      ]);
      if (done === "late") say("the trace did not end");
    }
    pausing = true;
    const paused = new Promise<"paused">((resolve) => {
      session.once("Debugger.paused", () => resolve("paused"));
    });
    void session.send("Debugger.pause").catch(() => undefined);
    const outcome = await Promise.race([paused, sleep(5_000)]);
    say(
      outcome === "paused"
        ? "JavaScript was running (stack above)"
        : "no JavaScript to pause: the page is stuck outside of JavaScript",
    );
  };

  void (async () => {
    while (!stopped) {
      const answer = await Promise.race([
        session
          .send("Runtime.evaluate", { expression: "1" })
          .then(() => "ok")
          .catch(() => "closed"),
        sleep(silentMs),
      ]);
      if (stopped || answer === "closed") return;
      if (answer === "late") {
        await report().catch((error: unknown) =>
          say(`failed: ${String(error)}`),
        );
        return;
      }
      await sleep(POLL_MS);
    }
  })();
  return async () => {
    stopped = true;
    if (tracing) await browser?.stopTracing();
  };
}
