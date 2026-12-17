import { useCallback, useState } from "react";

import { withRecordedStates } from "@/client/features/work-items/lib/work-log";

/**
 * 詳細の画面が持つ、開閉の状態。状況のタブの回と、作業ログのタブの行と区切り。
 * 画面が持つので、タブを移っても、読み直しても残る。
 *
 * @returns `toggledAttempts` は、状況のタブで人が開閉した回(実行の ID から、開いているかへ)。
 *   `logStates` は、作業ログのタブの、行と起動の区切りの開閉の状態。
 *   `toggleAttempt` と `toggleLogEntry` は、人が開閉したときに呼ぶ。
 *   `recordLogSections` は、初めて見せた区切りの開閉を、まとめて記録する。
 *   返す関数は、どの描画でも同じものである。
 */
export function useDetailToggles() {
  // 状況のタブで人が開閉した回。
  const [toggledAttempts, setToggledAttempts] = useState<
    ReadonlyMap<string, boolean>
  >(() => new Map());
  const toggleAttempt = useCallback((runId: string, open: boolean) => {
    setToggledAttempts((current) => new Map(current).set(runId, open));
  }, []);
  // 作業ログのタブの、行と起動の区切りの開閉の状態。値は、開いているか。鍵は `<実行の ID>:<行の位置>` と、`<実行の ID>:section:<起動の行の位置>`。
  // 人が開閉した行と区切り、初めて見せた区切りの開閉だけが入る。
  const [logStates, setLogStates] = useState<ReadonlyMap<string, boolean>>(
    () => new Map(),
  );
  const toggleLogEntry = useCallback((key: string, open: boolean) => {
    setLogStates((current) => new Map(current).set(key, open));
  }, []);
  const recordLogSections = useCallback(
    (record: ReadonlyMap<string, boolean>) => {
      setLogStates((current) => withRecordedStates(current, record));
    },
    [],
  );
  return {
    toggledAttempts,
    toggleAttempt,
    logStates,
    toggleLogEntry,
    recordLogSections,
  };
}
