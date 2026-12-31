// このアプリは、画面に直接書いたCSSを使わせない（Content-Security-Policy）。
// ターミナルの部品（xterm.js）は<style>とstyle属性でCSSを書くので、
// 同じ内容を、許されている書き方（CSSStyleSheetと、要素のstyle）に置き換える。

/** <style>の代わり。書いた文を、画面のCSSに足す */
function sheetElement(sheets: Set<CSSStyleSheet>): HTMLElement {
  const sheet = new CSSStyleSheet();
  sheets.add(sheet);
  document.adoptedStyleSheets.push(sheet);
  const element = document.createElement('template');
  Object.defineProperty(element, 'textContent', {
    set: (css: string) => {
      sheet.replaceSync(css);
    },
    get: () => '',
  });
  return element;
}

/** style属性の代わりに、1つずつ要素のstyleに入れる。まとめて書くcssTextは、style属性と同じく止められる */
function setAttribute(this: HTMLSpanElement, name: string, value: string): void {
  if (name !== 'style') {
    Element.prototype.setAttribute.call(this, name, value);
    return;
  }
  for (const line of value.split(';')) {
    const at = line.indexOf(':');
    if (at > 0) this.style.setProperty(line.slice(0, at).trim(), line.slice(at + 1).trim());
  }
}

/** runの中で部品が作る<style>を置き換える。戻り値を呼ぶと、足したCSSを外す */
export function withoutInlineCss(run: () => void): () => void {
  // 部品は、文字ごとの色を<span>のstyle属性に書く。いつものdocumentで作るので、どの<span>にも効かせる
  HTMLSpanElement.prototype.setAttribute = setAttribute;
  const sheets = new Set<CSSStyleSheet>();
  const create = document.createElement.bind(document);
  document.createElement = (name: string) =>
    name === 'style' ? sheetElement(sheets) : create(name);
  try {
    run();
  } finally {
    Reflect.deleteProperty(document, 'createElement');
  }
  return () => {
    document.adoptedStyleSheets = document.adoptedStyleSheets.filter((s) => !sheets.has(s));
  };
}
