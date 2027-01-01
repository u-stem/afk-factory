import { CircleAlertIcon, CircleCheckIcon } from "lucide-react";
import type { CSSProperties } from "react";
import { toast, Toaster as Sonner } from "sonner";

import { Phrases } from "@/client/components/phrases";
import { QuotedText } from "@/client/components/quoted-text";
import { useTheme } from "@/client/hooks/use-theme";
import type { QuotedMessage } from "@/client/lib/quoted-message";
import { errorToastMs } from "@/client/lib/toast-duration";
import { toasterPlacement, type ToastPlace } from "@/client/lib/toast-place";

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

// 「元に戻す」を持つトーストの出ている時間。sonner の既定(4秒)より長くする。
// 確認を出さない削除では、戻す機会がこのトーストだけになるため。
const UNDO_TOAST_DURATION_MS = 10_000;

/**
 * 操作の結果を知らせるトーストの置き場。アプリの枠に1つだけ置く。
 *
 * 積み重ねは、sonner の既定に従う。位置は、右下のアシスタントのボタンと枠を避ける(`toast-place.ts`)。
 * 出ている時間も既定に従う。ただし、「元に戻す」を持つトーストは長く出し(`notifyUndoable`)、エラーのトーストは、文の長さに合わせる(`errorToastMs`)。
 * 読み上げは、sonner の `aria-live` の領域が受け持つ。
 * 動きを減らす設定では、sonner 自身の規則と `index.css` の規則の両方が動きを止めるので、手当ては要らない。
 */
export function Toaster({ place }: { place: ToastPlace }) {
  const { theme } = useTheme();
  return (
    <Sonner
      {...toasterPlacement(place)}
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
        // 閉じるボタンを持つのは、自分で消えない画面の古さの知らせだけ(`notifyOutdatedScreen`)。
        closeButtonAriaLabel: "閉じる",
      }}
    />
  );
}

// 結果を伝えるだけの文は、トーストが一覧を広く覆わないよう、2行で切る。全文は読み上げで伝わる。
// エラーの文は切らない(`notifyError`)。後ろに、することを書いているため。
// 切る指定は、タイトルの欄ではなく文の側に置く。名前を括弧に入れた文(QuotedText)は1行に収めるので、2行で切る箱に入れないため。
function ClampedText({ text }: { text: string }) {
  return (
    <span className="line-clamp-2">
      <Phrases text={text} />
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
 * @param note 文の下の行に、切らずに出す短い補足。文に続けると、長い名前のときに隠れるため、分ける。省くと、出さない。
 * @returns 出したトーストの ID。`dismissToast` に渡すと、そのトーストを消す。
 */
export function notifyUndoable(
  message: string | QuotedMessage,
  undo: () => void,
  note?: string,
): string | number {
  return toast.success(<ToastText message={message} />, {
    description: note === undefined ? undefined : <Phrases text={note} />,
    action: undoAction(undo),
    duration: UNDO_TOAST_DURATION_MS,
  });
}

/**
 * 操作の結果を、操作を持たないトーストで知らせる。戻す入口がなく、画面の変化だけでは足りないときに使う。
 *
 * @param message 知らせる文。文字列は、文節の切れ目でだけ改行する。名前を括弧に入れた文は、1行に収め、長い名前だけを切る。
 */
export function notifyDone(message: string | QuotedMessage): void {
  toast.success(<ToastText message={message} />);
}

/**
 * 通信かサーバーの失敗を、すぐ同じ操作を頼み直せる「もう一度試す」を持つトーストで知らせる。「元に戻す」と同じ長さで出す。
 *
 * @param message 知らせる文。文節の切れ目でだけ改行する。
 * @param retry 「もう一度試す」で呼ぶ関数。
 */
export function notifyRetryableError(message: string, retry: () => void): void {
  toast.error(<Phrases text={message} />, {
    action: {
      label: "もう一度試す",
      onClick: () => {
        releaseToastFocus();
        retry();
      },
    },
    duration: UNDO_TOAST_DURATION_MS,
  });
}

/**
 * ダイアログの外で終わる操作の失敗を、トーストで知らせる。
 *
 * @param message 知らせる文。文節の切れ目でだけ改行し、切らずに最後まで出す。
 * @param undo 「元に戻す」で呼ぶ関数。省くと、操作を置かず、文を読める時間だけ出す(`errorToastMs`)。
 */
export function notifyError(message: string, undo?: () => void): void {
  toast.error(
    <Phrases text={message} />,
    undo === undefined
      ? { duration: errorToastMs(message) }
      : { action: undoAction(undo), duration: UNDO_TOAST_DURATION_MS },
  );
}

/**
 * トーストを消す。もう消えていれば、何もしない。
 *
 * @param id `notifySuccess` などが返した ID。
 */
export function dismissToast(id: string | number): void {
  toast.dismiss(id);
}

/**
 * 開いている画面が、動いているサーバーより古いことを、トーストで知らせる。
 *
 * ほかのトーストと違い、自分では消えない。画面が古い間は、読み込み直すまで残す。
 * 閉じるボタンと、スワイプで閉じられる。閉じたら `onDismiss` を呼ぶ。`dismissToast` で消したときも呼ばれる。
 * 重ならないようにするのは、呼ぶ側の役目(`stepNotice`)。
 *
 * @param reload 「読み込み直す」で呼ぶ関数。
 * @param onDismiss トーストが閉じられたとき、消されたときに呼ぶ関数。
 * @returns 出したトーストの ID。`dismissToast` に渡すと、そのトーストを消す。
 */
export function notifyOutdatedScreen(
  reload: () => void,
  onDismiss: () => void,
): string | number {
  return toast(<ClampedText text="新しいバージョンに更新されました" />, {
    duration: Infinity,
    closeButton: true,
    action: { label: "読み込み直す", onClick: reload },
    onDismiss,
  });
}
