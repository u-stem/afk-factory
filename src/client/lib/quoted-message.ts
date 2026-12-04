/**
 * 名前を括弧に入れた文(`「<quoted>」<after>`)。
 *
 * 名前と後ろの文を分けて持つ。トーストが、長い名前だけを切り、後ろの文(何をしたか)を残せるようにするため。
 */
export type QuotedMessage = {
  readonly quoted: string;
  readonly after: string;
};
