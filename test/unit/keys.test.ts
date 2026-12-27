import { test as prop, fc } from '@fast-check/vitest';
import { describe, expect, test } from 'vitest';
import { onEnter } from '../../src/shared/keys.ts';
import type { KeyPress } from '../../src/shared/keys.ts';

const press = (o: Partial<KeyPress> = {}): KeyPress => ({
  key: 'Enter',
  shiftKey: false,
  ctrlKey: false,
  altKey: false,
  metaKey: false,
  repeat: false,
  isComposing: false,
  keyCode: 13,
  ...o,
});
const any = fc.record({
  key: fc.constantFrom('Enter', 'a', 'Process', ' ', 'Tab'),
  shiftKey: fc.boolean(),
  ctrlKey: fc.boolean(),
  altKey: fc.boolean(),
  metaKey: fc.boolean(),
  repeat: fc.boolean(),
  isComposing: fc.boolean(),
  keyCode: fc.constantFrom(13, 229, 65),
});
const mode = fc.constantFrom('enter', 'ctrl-enter');

describe('送信のキー', () => {
  test('2つの設定', () => {
    expect(onEnter(press(), 'enter')).toBe('send');
    expect(onEnter(press({ shiftKey: true }), 'enter')).toBe('none');
    expect(onEnter(press({ ctrlKey: true }), 'enter')).toBe('send');
    expect(onEnter(press(), 'ctrl-enter')).toBe('none');
    expect(onEnter(press({ ctrlKey: true }), 'ctrl-enter')).toBe('send');
    expect(onEnter(press({ metaKey: true }), 'ctrl-enter')).toBe('send');
    expect(onEnter(press({ ctrlKey: true, shiftKey: true }), 'ctrl-enter')).toBe('none');
    expect(onEnter(press({ altKey: true }), 'enter')).toBe('none');
  });
  prop.prop([any, mode])('変換の途中と確定では、どちらの設定でも何もしない', (e, m) => {
    expect(onEnter({ ...e, isComposing: true }, m)).toBe('none');
    expect(onEnter({ ...e, keyCode: 229 }, m)).toBe('none');
  });
  prop.prop([any, mode])('Enterのほかでは送信せず、押したままでは1回しか送信しない', (e, m) => {
    if (e.key !== 'Enter') expect(onEnter(e, m)).toBe('none');
    expect(onEnter({ ...e, repeat: true }, m)).not.toBe('send');
  });
});
