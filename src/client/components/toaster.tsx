import { CircleAlertIcon, CircleCheckIcon } from "lucide-react";
import type { CSSProperties } from "react";
import { toast, Toaster as Sonner } from "sonner";

import { Phrases } from "@/client/components/phrases";
import { useTheme } from "@/client/hooks/use-theme";

// React.CSSProperties は CSS 変数を持たない。
// このプロジェクトの lint は型アサーションを禁じているので、型を広げて渡す。
type StyleWithVariables = CSSProperties & Record<`--${string}`, string>;

function styleWithVariables(style: StyleWithVariables): CSSProperties {
  return style;
}

// 色、枠、角丸を、アプリのトークンに差し替える。shadcn/ui の Sonner と同じ割り当て。
// sonner の CSS は層の外にあり、Tailwind のクラスより強いので、要素に直接書く。
// 書体は、アプリの書体を受け継ぐ。sonner の書体の指定には、日本語の書体がないため。
const TOASTER_STYLE = styleWithVariables({
  "--normal-bg": "var(--popover)",
  "--normal-text": "var(--popover-foreground)",
  "--normal-border": "var(--border)",
  "--border-radius": "var(--radius)",
  fontFamily: "inherit",
});

// 影は、ダイアログと同じトークンにする。sonner の影は、色を直に書いた値のため。
// sonner の box-shadow に勝つよう、!important を付ける。
// Tailwind の影と輪は同じ box-shadow に重ねて書かれるので、フォーカスの輪を足しても影は消えない。
const TOAST_CLASS =
  "shadow-lg! focus-visible:ring-[3px] focus-visible:ring-ring/50";

// フォーカスの輪は、アプリのボタンと同じにする。sonner の輪は黒の半透明で、ダークでは見えないため。
// sonner の box-shadow に勝つよう、!important を付ける。
const BUTTON_FOCUS_RING =
  "focus-visible:ring-[3px]! focus-visible:ring-ring/50";

// 「元に戻す」を持つトーストの出ている時間。sonner の既定(4 秒)より長くする。
// 確認を出さない削除では、戻す機会がこのトーストだけになるため。
const UNDO_TOAST_DURATION_MS = 10_000;

/**
 * 操作の結果を知らせるトーストの置き場。アプリの枠に1つだけ置く。
 *
 * 位置と積み重ねは、sonner の既定に従う。
 * 出ている時間も既定に従う。ただし、「元に戻す」を持つトーストは長く出す(`notifyUndoable`)。
 * 読み上げは、sonner の `aria-live` の領域が受け持つ。
 * 動きを減らす設定では、sonner 自身の規則と `index.css` の規則の両方が動きを止めるので、手当ては要らない。
 */
export function Toaster() {
  const { theme } = useTheme();
  return (
    <Sonner
      theme={theme}
      containerAriaLabel="通知"
      icons={{
        success: <CircleCheckIcon className="size-4 text-primary-text" />,
        error: <CircleAlertIcon className="size-4 text-destructive" />,
      }}
      style={TOASTER_STYLE}
      toastOptions={{
        classNames: {
          toast: TOAST_CLASS,
          // 長い文を2行で切るのは、文ごとに決める(ClampedText、QuotedText)。
          title: "text-pretty",
          actionButton: BUTTON_FOCUS_RING,
        },
        // ボタンの角の丸みを、アプリの小さな部品にそろえる。
        actionButtonStyle: { borderRadius: "calc(var(--radius) - 4px)" },
      }}
    />
  );
}

// 長い文で、トーストが一覧を広く覆わないよう、2行で切る。全文は読み上げで伝わる。
// 切る指定は、タイトルの欄ではなく文の側に置く。WebKit では、2行で切る箱の中で、1行の省略記号(…)が出ないため(QuotedText)。
function ClampedText({ text }: { text: string }) {
  return (
    <span className="line-clamp-2">
      <Phrases text={text} />
    </span>
  );
}

/** 名前を括弧に入れた文(`「<quoted>」<after>`)。トーストでは、名前だけを切る。 */
export type QuotedMessage = {
  readonly quoted: string;
  readonly after: string;
};

// 括弧の中の名前だけを1行で切り、閉じ括弧と後ろの文は切らない。長い名前でも、何をしたかが読めるようにするため。
// 切るのは見た目だけで、読み上げは全文を伝える。
function QuotedText({ message }: { message: QuotedMessage }) {
  return (
    <span className="flex min-w-0">
      <span className="min-w-0 truncate">「{message.quoted}</span>
      <span className="shrink-0">」{message.after}</span>
    </span>
  );
}

// トーストの文。文字列は2行で切り、名前を括弧に入れた文は名前だけを切る。
function ToastText({ message }: { message: string | QuotedMessage }) {
  return typeof message === "string" ? (
    <ClampedText text={message} />
  ) : (
    <QuotedText message={message} />
  );
}

/** トーストに置く操作。押すと、操作を実行してからトーストを閉じる。 */
export type ToastAction = {
  readonly label: string;
  readonly onClick: () => void;
};

/**
 * 成功したことを、トーストで知らせる。
 *
 * @param message 知らせる文。文字列は、文節の切れ目でだけ改行する。名前を括弧に入れた文は、1行に収め、長い名前だけを切る。
 * @param action トーストに置く操作。
 * @returns 出したトーストの ID。`dismissToast` に渡すと、そのトーストを消す。
 */
export function notifySuccess(
  message: string | QuotedMessage,
  action: ToastAction,
): string | number {
  return toast.success(<ToastText message={message} />, { action });
}

// 押した「元に戻す」からフォーカスを外し、sonner に、トーストの前にいた要素へ返させる。
// sonner は、フォーカスがトーストへ入ったときに、その前の要素を覚えている。
// トーストから出るときか、トーストが外れるときに、その要素へフォーカスを戻す。
// ここで外しておかないと、「元に戻す」の後で別の要素へ移したフォーカスを、あとから奪われる。
function releaseToastFocus(): void {
  const active = document.activeElement;
  if (
    active instanceof HTMLElement &&
    active.closest("[data-sonner-toaster]")
  ) {
    active.blur();
  }
}

// 「元に戻す」の操作。フォーカスを外してから、操作を実行する。
function undoAction(undo: () => void): ToastAction {
  return {
    label: "元に戻す",
    onClick: () => {
      releaseToastFocus();
      undo();
    },
  };
}

/**
 * 取り消せる操作の結果を、「元に戻す」を持つトーストで知らせる。ほかのトーストより長く出す。
 *
 * @param message 知らせる文。文字列は、文節の切れ目でだけ改行する。名前を括弧に入れた文は、1行に収め、長い名前だけを切る。
 * @param undo 「元に戻す」で呼ぶ関数。
 */
export function notifyUndoable(
  message: string | QuotedMessage,
  undo: () => void,
): void {
  toast.success(<ToastText message={message} />, {
    action: undoAction(undo),
    duration: UNDO_TOAST_DURATION_MS,
  });
}

/**
 * ダイアログの外で終わる操作の失敗を、トーストで知らせる。
 *
 * @param message 知らせる文。文節の切れ目でだけ改行する。
 * @param undo 「元に戻す」で呼ぶ関数。省くと、操作を置かず、既定の時間で消える。
 */
export function notifyError(message: string, undo?: () => void): void {
  if (undo === undefined) {
    toast.error(<ClampedText text={message} />);
    return;
  }
  toast.error(<ClampedText text={message} />, {
    action: undoAction(undo),
    duration: UNDO_TOAST_DURATION_MS,
  });
}

/**
 * トーストを消す。もう消えていれば、何もしない。
 *
 * @param id `notifySuccess` が返した ID。
 */
export function dismissToast(id: string | number): void {
  toast.dismiss(id);
}
