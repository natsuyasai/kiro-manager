// アプリ設定。
import path from 'node:path';
import { paneWidth } from '../../shared/states.ts';
import type { Ops } from '../../shared/types.ts';
import type { Core } from '../common/core.ts';
import { must } from '../common/errors.ts';
import type { Parts } from '../parts.ts';
import { within } from './place.ts';

export class SettingsKeeper {
  readonly #core: Core;

  constructor(parts: Parts) {
    this.#core = parts.core;
  }

  get root(): string {
    return this.#core.settings().root;
  }

  /** 起動の時に指定された、プロジェクトの保存先 */
  setRoot(root: string): void {
    this.setSettings({ ...this.#core.settings(), root });
  }

  setSettings({ max, hooks, wtRoot, root, sendKey }: Ops['setSettings']): void {
    must(
      Number.isInteger(max) && max >= 1 && max <= 4,
      '同時に実行する作業の数は、1から4までです。',
      'max',
    );
    const full = 'C:\\ から始まるパスを入力してください。';
    must(path.isAbsolute(wtRoot), full, 'wtRoot');
    must(path.isAbsolute(root), full, 'root');
    const paths = { wtRoot: path.resolve(wtRoot), root: path.resolve(root) };
    must(
      !within(paths.root, paths.wtRoot) && !within(paths.wtRoot, paths.root),
      'プロジェクトの保存先と作業用コピーの保存先は、別のフォルダにしてください。',
      'wtRoot',
    );
    this.#core.store.put('kv', { ...this.#core.settings(), max, hooks, sendKey, ...paths });
    this.#core.touch();
  }

  setTheme({ theme }: Ops['setTheme']): void {
    this.#core.store.put('kv', { ...this.#core.settings(), theme });
    this.#core.touch();
  }

  setPane({ width }: Ops['setPane']): void {
    must(Number.isFinite(width), '詳細パネルの幅が正しくありません。');
    this.#core.store.put('kv', { ...this.#core.settings(), pane: paneWidth(width) });
    this.#core.touch();
  }
}
