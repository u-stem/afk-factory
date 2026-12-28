import { DiffModeEnum, DiffView } from "@git-diff-view/react";
import {
  type MouseEvent,
  type Ref,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useReducer,
  useRef,
} from "react";

import { useInstantResize } from "@/client/components/height-reveal";
import { useTheme } from "@/client/hooks/use-theme";
import {
  buildDiffFile,
  type DiffFile,
  expandButtonLabel,
  hasHiddenLines,
  highlightsSyntax,
} from "@/client/lib/diff-file";
import { isFocusLost } from "@/client/lib/main-content";

// 字の大きさ(px)。広い幅の、状況のタブの、失敗の出力の箱(text-xs)と同じにする。スマホの幅でも上げない。1行に入る文字が減り、コードが読みにくくなるため。
const FONT_SIZE = 12;

// ライブラリが描く、広げる操作のボタン。
const EXPAND_BUTTON = "button.diff-widget-tooltip";

// ライブラリが、押し始めるたびに中身を書き換える style 要素。描いた行の変化には数えない。
const SELECT_STYLE = "style[data-select-style]";

// `DiffView` の ref が返すもの。描くのに使う、ライブラリが写した差分を取り出せる。
type DiffViewHandle = { readonly getDiffFileInstance: () => DiffFile | null };

/** `useFileDiff` が返す、組み立てた差分と、その広げ方。`FileDiff` に渡す。 */
export type FileDiffState = {
  readonly file: DiffFile;
  /** 色分けを付けたか(`highlightsSyntax`)。 */
  readonly highlight: boolean;
  /** 広げる操作で出せる行が、まだ残っているか。 */
  readonly expandable: boolean;
  /** 隠れた行を、すべて広げる。 */
  readonly expandAll: () => void;
  /** 描いた行が変わったこと(広げたこと)を伝える。`FileDiff` が呼ぶ。 */
  readonly onRowsChange: () => void;
};

/**
 * 前と後の中身から、差分を組み立てる(`buildDiffFile`)。中身がないときは組み立てない。
 *
 * 組み立ては描く前に済ませる(`useMemo`)。中身が同じなら、読み直しても組み立て直さず、広げた行もそのまま残す。
 * テーマが替わっても組み立て直さない。色は src/client/styles/diff-view.css がトークンで決めるため。
 *
 * @param path ファイルのパス。
 * @param text 前と後の中身。ない側は空の文字列で渡す。差分を出さないときは undefined。
 * @returns `FileDiff` に渡す差分と、すべて広げる操作。`text` が undefined なら undefined。
 */
export function useFileDiff(
  path: string,
  text: { readonly before: string; readonly after: string } | undefined,
): FileDiffState | undefined {
  const before = text?.before;
  const after = text?.after;
  const file = useMemo(
    () =>
      before === undefined || after === undefined
        ? undefined
        : buildDiffFile(path, before, after),
    [path, before, after],
  );
  // 広げた行は、ライブラリが自分の中で描き直す。残りがあるかは、広げたと伝わったときだけ数え直す。
  // 全部の行を見るので、読み直しのたびには数えない。
  const [rowsVersion, onRowsChange] = useReducer(
    (count: number) => count + 1,
    0,
  );
  const expandable = useMemo(
    () => file !== undefined && hasHiddenLines(file),
    [file, rowsVersion],
  );
  const expandAll = useCallback(() => file?.onAllExpand("unified"), [file]);
  if (file === undefined || text === undefined) return undefined;
  return {
    file,
    highlight: highlightsSyntax(path, text),
    expandable,
    expandAll,
    onRowsChange,
  };
}

// 広げる操作のボタンから、ライブラリの英語の title を外し、日本語の読み上げの名前を付ける。
// title は待たずに英語で出るため(docs/ui/principles.md の「ツールチップ」)。
function relabelExpandButtons(root: HTMLElement) {
  for (const button of root.querySelectorAll<HTMLElement>(EXPAND_BUTTON)) {
    if (button.hasAttribute("title")) button.removeAttribute("title");
    const label = expandButtonLabel(button.dataset.title);
    if (label !== undefined && button.getAttribute("aria-label") !== label) {
      button.setAttribute("aria-label", label);
    }
  }
}

/**
 * 1つのファイルの、前と後の中身の差分。2つ以上の画面で使いうるので、共有の部品にする。
 *
 * 決まりは docs/ui/detail.md の「差分の見せ方」にある。
 * 1列(unified)で、行番号と +/- の印を出し、行の中で変わった語を強調する。ハンクの前後3行だけを出し、間と端に広げる操作を置く。
 * 長い行は折り返さず、差分の中で横にスクロールする。
 * 広げた行は、押したらすぐ出す。外の `HeightReveal` にも、高さを動かさないよう頼む(`useInstantResize`)。
 * 広げたことは、ライブラリが描くのに使う差分(`DiffView` の ref)を購読して知り、`onRowsChange` で伝える。
 * 広げて押したボタンが消え、フォーカスが行き場を失ったら、差分の領域へ移す。
 * 読み込んだ後にフォーカスを移せるよう、領域にしてフォーカスを受けられるようにする。
 * `diff` は `useFileDiff` が組み立てた差分、`label` は領域の読み上げの名前、`ref` は領域の要素である。
 */
export function FileDiff({
  diff,
  label,
  ref,
}: {
  diff: FileDiffState;
  label: string;
  ref?: Ref<HTMLDivElement>;
}) {
  const { theme } = useTheme();
  const regionRef = useRef<HTMLDivElement>(null);
  const viewRef = useRef<HTMLDivElement>(null);
  const handleRef = useRef<DiffViewHandle>(null);
  const requestInstant = useInstantResize();
  const { file, highlight, onRowsChange } = diff;
  const setRegion = useCallback(
    (node: HTMLDivElement | null) => {
      regionRef.current = node;
      if (typeof ref === "function") ref(node);
      else if (ref !== undefined && ref !== null) ref.current = node;
    },
    [ref],
  );
  // ライブラリは、渡した差分を写して描く。広げる操作は写しを変え、渡した差分には伝わらないため、写しを購読する。
  // 渡した差分の「すべて広げる」は、写しにも伝わる。
  useEffect(
    () => handleRef.current?.getDiffFileInstance()?.subscribe(onRowsChange),
    [file, onRowsChange],
  );
  // ライブラリは、広げるたびに自分の中だけで描き直すので、要素の変化を見て、そのたびにボタンの名前を直す。
  useLayoutEffect(() => {
    const view = viewRef.current;
    if (view === null) return;
    relabelExpandButtons(view);
    const observer = new MutationObserver((records) => {
      relabelExpandButtons(view);
      const rowsChanged = records.some(
        (record) =>
          record.type === "childList" &&
          !(
            record.target instanceof Element &&
            record.target.matches(SELECT_STYLE)
          ),
      );
      if (rowsChanged && isFocusLost(document.activeElement)) {
        regionRef.current?.focus({ preventScroll: true });
      }
    });
    observer.observe(view, {
      subtree: true,
      childList: true,
      attributes: true,
      attributeFilter: ["title"],
    });
    return () => observer.disconnect();
  }, []);
  const onClickCapture = useCallback(
    (event: MouseEvent<HTMLDivElement>) => {
      if (
        event.target instanceof Element &&
        event.target.closest(EXPAND_BUTTON) !== null
      ) {
        requestInstant();
      }
    },
    [requestInstant],
  );
  return (
    <div
      ref={setRegion}
      role="region"
      aria-label={label}
      tabIndex={-1}
      className="file-diff font-mono outline-none"
    >
      {/* 広げる操作は、ライブラリのボタンが受ける。押したことだけを、捕まえる段階で知る。 */}
      <div ref={viewRef} onClickCapture={onClickCapture}>
        {/* テーマは、ライブラリの印(data-theme)を合わせるために渡す。色は diff-view.css がトークンで決める。 */}
        <DiffView
          ref={handleRef}
          diffFile={file}
          diffViewMode={DiffModeEnum.Unified}
          diffViewTheme={theme}
          diffViewHighlight={highlight}
          diffViewFontSize={FONT_SIZE}
        />
      </div>
    </div>
  );
}
