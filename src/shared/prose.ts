// 文の中から、フォルダやファイルの場所を見つける。URL、「A/B」、「12/27」は場所ではない。
const PATH = /((?<![\w:/.~-])(?:[A-Za-z]:[\\/](?!\/)|\/(?=[\w.~-]))[^\s「」『』、。（）]+)/;

/** 場所と、それ以外の文に分ける。1つおきに場所が来る */
export const splitPaths = (text: string): string[] => text.split(PATH);
