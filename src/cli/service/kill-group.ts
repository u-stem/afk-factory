/**
 * 子が先頭になったプロセスグループ全体に、SIGKILL を送る。
 *
 * グループに送れなかったとき(すでに終わっているなど)は、子だけを止めようとする。
 *
 * @param child 子のプロセス。グループの先頭として起こしたもの。
 * @param send シグナルを送る関数。負の pid は、グループを指す。テストが替える。
 */
export function killGroup(
  child: { readonly pid: number; readonly kill: (signal: "SIGKILL") => void },
  send: (pid: number, signal: "SIGKILL") => void = (pid, signal) => {
    process.kill(pid, signal);
  },
): void {
  try {
    send(-child.pid, "SIGKILL");
  } catch {
    child.kill("SIGKILL");
  }
}
