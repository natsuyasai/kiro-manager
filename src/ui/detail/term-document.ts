// ターミナルの部品（xterm.js）に渡すdocument。
// このアプリは、画面に直接書いたCSSを使わせない（Content-Security-Policy）。部品は<style>とstyle属性でCSSを書くので、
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

function styled(element: HTMLElement): HTMLElement {
  const set = element.setAttribute.bind(element);
  element.setAttribute = (name, value) => {
    if (name === 'style') element.style.cssText = value;
    else set(name, value);
  };
  // 部品は、前の文字の要素を写して、次の文字に使う
  const clone = element.cloneNode.bind(element);
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- 写したものは、元と同じ種類の要素
  element.cloneNode = (deep) => styled(clone(deep) as HTMLElement);
  return element;
}

/**
 * openingは、部品が画面を作る間だけ使う。部品の一部は、渡したdocumentではなく、いつものdocumentで<style>を作る。
 * disposeは、足したCSSを外す
 */
export function termDocument(): {
  document: Document;
  opening: (run: () => void) => void;
  dispose: () => void;
} {
  const sheets = new Set<CSSStyleSheet>();
  const create = (name: string): HTMLElement =>
    name === 'style' ? sheetElement(sheets) : styled(document.createElement(name));
  const made = new Proxy(document, {
    get: (target, name) => {
      if (name === 'createElement') return create;
      const value: unknown = Reflect.get(target, name, target);
      return typeof value === 'function' ? (value.bind(target) as unknown) : value;
    },
  });
  return {
    document: made,
    opening: (run) => {
      const own = document.createElement.bind(document);
      document.createElement = (name: string) => (name === 'style' ? create(name) : own(name));
      try {
        run();
      } finally {
        Reflect.deleteProperty(document, 'createElement');
      }
    },
    dispose: () => {
      document.adoptedStyleSheets = document.adoptedStyleSheets.filter((s) => !sheets.has(s));
    },
  };
}
