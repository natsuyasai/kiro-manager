// 書きかけの文を、読み込み直した後も残す。
import { describe, expect, test } from 'vitest';
import { fc, test as prop } from '@fast-check/vitest';
import { Drafts, keepHere, readForm, readHere } from '../../src/ui/common/drafts.ts';
import type { Shelf } from '../../src/ui/common/drafts.ts';
import { sentence } from '../../src/ui/chat/PermitCard.tsx';
import { whyNoAside } from '../../src/ui/chat/Aside.tsx';

class FakeShelf implements Shelf {
  readonly all = new Map<string, string>();
  full = false;
  getItem(name: string): string | null {
    return this.all.get(name) ?? null;
  }
  setItem(name: string, text: string): void {
    if (this.full) throw new Error('いっぱい');
    this.all.set(name, text);
  }
  removeItem(name: string): void {
    this.all.delete(name);
  }
}

describe('書きかけの文', () => {
  const writes = fc.array(fc.tuple(fc.constantFrom('say:j1', 'fix:t1'), fc.string()), {
    maxLength: 20,
  });
  prop.prop([writes])('読み込み直した後も、最後に書いた文が残る。消した文は出てこない', (all) => {
    const shelf = new FakeShelf();
    const drafts = new Drafts(shelf);
    const last = new Map<string, string>();
    for (const [key, text] of all) {
      if (text === '') {
        drafts.delete(key);
        last.delete(key);
      } else {
        drafts.set(key, text);
        last.set(key, text);
      }
    }
    const again = new Drafts(shelf);
    for (const key of ['say:j1', 'fix:t1']) {
      expect(drafts.get(key)).toBe(last.get(key));
      expect(again.get(key)).toBe(last.get(key));
    }
  });
  test('残せない時は、開いている間だけ覚え、古い文を後で出さない', () => {
    const shelf = new FakeShelf();
    const drafts = new Drafts(shelf);
    drafts.set('say:j1', '古い文');
    shelf.full = true;
    drafts.set('say:j1', '新しい文');
    expect(drafts.get('say:j1')).toBe('新しい文');
    expect(new Drafts(shelf).get('say:j1')).toBeUndefined();
  });
  test('保存を禁じたブラウザーでも、開いている間は覚えている', () => {
    const drafts = new Drafts(null);
    drafts.set('say:j1', '文');
    expect(drafts.get('say:j1')).toBe('文');
  });
  test('送信していない添付は、読み込み直した後に残さない', () => {
    const shelf = new FakeShelf();
    new Drafts(shelf).set('files:j1', 'f1');
    expect(shelf.all.size).toBe(0);
  });
});

describe('カードの書きかけ', () => {
  const first = { title: 'もと', way: {} };
  test('書いた分だけを、初めの内容に重ねる', () => {
    expect(readForm('{"title":"直した","way":{"flow":true}}', first)).toEqual({
      title: '直した',
      way: { flow: true },
    });
  });
  test.each(['', '壊れた文', 'null', '3', '{"title":"欄が足りない"}'])(
    '「%s」なら、初めの内容を使う',
    (text) => {
      expect(readForm(text, first)).toBe(first);
    },
  );
});

describe('開いている所', () => {
  const PAGES = ['home', 'work', 'settings'] as const;
  test('読み込み直した後も、開いていたページ、プロジェクト、詳細に出していたものが残る', () => {
    const shelf = new FakeShelf();
    keepHere(new Drafts(shelf), { page: 'work', project: 'j2', picked: 't1' });
    expect(readHere(new Drafts(shelf), PAGES, 'home')).toEqual({
      page: 'work',
      project: 'j2',
      picked: 't1',
    });
  });
  test('何も残っていなければ、初めのページから始める', () => {
    expect(readHere(new Drafts(new FakeShelf()), PAGES, 'home')).toEqual({
      page: 'home',
      project: '',
      picked: null,
    });
  });
  test.each([
    '壊れた文',
    '{"page":"work"}',
    '{"page":"ないページ","project":"j2","picked":null}',
    '{"page":"work","project":3,"picked":null}',
  ])('読めない記録「%s」では、何も引き継がない', (text) => {
    const shelf = new FakeShelf();
    shelf.setItem('km-draft:here', text);
    expect(readHere(new Drafts(shelf), PAGES, 'home')).toEqual({
      page: 'home',
      project: '',
      picked: null,
    });
  });
  test('詳細に出していたものが読めなければ、プロジェクトのページだけを引き継ぐ', () => {
    const shelf = new FakeShelf();
    shelf.setItem('km-draft:here', '{"page":"work","project":"j2","picked":7}');
    expect(readHere(new Drafts(shelf), PAGES, 'home')).toEqual({
      page: 'work',
      project: 'j2',
      picked: null,
    });
  });
});

describe('画面に出す短い文', () => {
  test('注意の終わりには、いつも句点が1つある', () => {
    expect(sentence('ワークスペースの外を使うコマンドです')).toBe(
      'ワークスペースの外を使うコマンドです。',
    );
    expect(sentence('確認してください。')).toBe('確認してください。');
  });
  test.each([
    ['まだ会話がない', 'none', 'まだ始まっていません'],
    ['応答している', 'busy', '応答が終わってから'],
    ['今は動いていない', 'asleep', '今は動いていません'],
  ] as const)('相談を始められない理由: %s', (_name, asideBar, why) => {
    expect(whyNoAside({ asideBar })).toContain(why);
  });
  test('始められる時と、もう始めた相談では、理由を出さない', () => {
    expect(whyNoAside({})).toBe('');
    const aside = { id: 's1', state: 'ready' as const, talk: [], why: '' };
    expect(whyNoAside({ asideBar: 'busy', aside })).toBe('');
  });
});
