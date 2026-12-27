// 台帳。SQLiteのファイル1つに、種類・番号・中身(JSON)で保存する。書いた時点でディスクに残る。
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type {
  Area,
  Message,
  Permission,
  Place,
  Project,
  Settings,
  Task,
} from '../../shared/types.ts';
import { asJson, asText } from './json.ts';
import type { Proc } from './proc.ts';

export type ProcRecord = Proc & { id: string };

export interface Docs {
  task: Task;
  project: Project;
  place: Place;
  area: Area;
  msg: Message;
  perm: Permission;
  proc: ProcRecord;
  kv: Settings;
}
export type Kind = keyof Docs;

const SEQUENCE = 'seq';

export class Store {
  readonly #db: DatabaseSync;
  readonly #put;
  readonly #del;
  readonly #sequence = new Map<string, number>();
  readonly #docs: { [K in Kind]: Map<string, Docs[K]> } = {
    task: new Map(),
    project: new Map(),
    place: new Map(),
    area: new Map(),
    msg: new Map(),
    perm: new Map(),
    proc: new Map(),
    kv: new Map(),
  };

  constructor(file: string) {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    this.#db = new DatabaseSync(file);
    this.#db.exec(
      'PRAGMA locking_mode=EXCLUSIVE; PRAGMA journal_mode=DELETE; PRAGMA synchronous=FULL;',
    );
    // 2つ目の起動はここで失敗する
    this.#db.exec(
      'BEGIN EXCLUSIVE; CREATE TABLE IF NOT EXISTS doc(kind TEXT, id TEXT, json TEXT NOT NULL, PRIMARY KEY(kind,id)); COMMIT;',
    );
    this.#put = this.#db.prepare(
      'INSERT INTO doc(kind,id,json) VALUES(?,?,?) ON CONFLICT(kind,id) DO UPDATE SET json=excluded.json',
    );
    this.#del = this.#db.prepare('DELETE FROM doc WHERE kind=? AND id=?');
    for (const row of this.#db.prepare('SELECT kind,id,json FROM doc ORDER BY rowid').all()) {
      this.#load(asText(row['kind']), asText(row['id']), JSON.parse(asText(row['json'])));
    }
  }

  #load(kind: string, id: string, json: unknown): void {
    if (kind === 'kv' && id === SEQUENCE) {
      for (const [name, n] of Object.entries(asJson(json))) {
        if (typeof n === 'number') this.#sequence.set(name, n);
      }
      return;
    }
    if (!Object.hasOwn(this.#docs, kind)) return;
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- 自分が書いた記録だけを読む。種類は上で確かめた
    const known = kind as Kind;
    // putが型どおりに書いたもの
    (this.#docs[known] as Map<string, unknown>).set(id, json);
  }

  get<K extends Kind>(kind: K, id: string): Docs[K] | undefined {
    return this.#docs[kind].get(id);
  }

  all<K extends Kind>(kind: K, keep: (doc: Docs[K]) => boolean = () => true): Docs[K][] {
    return [...this.#docs[kind].values()].filter(keep);
  }

  put<K extends Kind>(kind: K, doc: Docs[K]): Docs[K] {
    this.#docs[kind].set(doc.id, doc);
    this.#put.run(kind, doc.id, JSON.stringify(doc));
    return doc;
  }

  del(kind: Kind, id: string): void {
    this.#docs[kind].delete(id);
    this.#del.run(kind, id);
  }

  /** 1から始まる通し番号。消した番号は使い直さない */
  next(name: string): number {
    const n = (this.#sequence.get(name) ?? 0) + 1;
    this.#sequence.set(name, n);
    const json = { id: SEQUENCE, ...Object.fromEntries(this.#sequence) };
    this.#put.run('kv', SEQUENCE, JSON.stringify(json));
    return n;
  }

  close(): void {
    this.#db.close();
  }
}
