// 台帳。SQLiteのファイル1つに、種類・番号・中身(JSON)で保存する。書いた時点でディスクに残る。
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type {
  Area,
  GuideKind,
  Message,
  Permission,
  Place,
  Plan,
  Project,
  RuleSet,
  Settings,
  Task,
  Thought,
} from '../../shared/types.ts';
import type { FixedId } from '../../shared/fixed.ts';
import { Bad, messageOf } from './errors.ts';
import { asJson, asText } from './json.ts';
import type { Proc } from './proc.ts';

export type ProcRecord = Proc & { id: string };

/** 利用者が書いた、セッションへの指示 */
export interface GuideRecord {
  id: GuideKind;
  /** 書き換えた基本の指示。nullなら、アプリの初めの内容に従う */
  base: string | null;
  /** 書き換えた時の、初めの内容 */
  from: string;
  extra: string;
}

/** 利用者が書き換えた、アプリが入れる指示。書き換えていない項目は、記録がない */
export interface FixedRecord {
  id: FixedId;
  text: string;
  /** 書き換えた時の、初めの内容 */
  from: string;
}

export interface Docs {
  task: Task;
  plan: Plan;
  project: Project;
  place: Place;
  area: Area;
  msg: Message;
  perm: Permission;
  thought: Thought & { project: string };
  proc: ProcRecord;
  kv: Settings;
  guide: GuideRecord;
  fixed: FixedRecord;
  /** アプリ全体の、許可のルール。1つだけ */
  rules: RuleSet & { id: 'app' };
}
export type Kind = keyof Docs;

/** プロジェクトの番号を持つ記録 */
const OWNED = ['task', 'plan', 'place', 'area', 'msg', 'perm', 'thought'] as const;

const SEQUENCE = 'seq';

export const unsaved = (why: string): string =>
  /full/i.test(why)
    ? 'ディスクの空き容量が足りないため、記録を保存できません。空き容量を増やしてから、もう一度操作してください。'
    : `記録を保存できません。ほかのプログラムが記録のファイルを使っていないか確認してから、もう一度操作してください（${why}）。`;

export class Store {
  readonly #db: DatabaseSync;
  readonly #put;
  readonly #del;
  /** 削除したプロジェクト。遅れて届いた書き込みで、記録が戻らないようにする */
  readonly #dropped = new Set<string>();
  readonly #sequence = new Map<string, number>();
  readonly #docs: { [K in Kind]: Map<string, Docs[K]> } = {
    task: new Map(),
    plan: new Map(),
    project: new Map(),
    place: new Map(),
    area: new Map(),
    msg: new Map(),
    perm: new Map(),
    thought: new Map(),
    proc: new Map(),
    kv: new Map(),
    guide: new Map(),
    fixed: new Map(),
    rules: new Map(),
  };

  constructor(file: string) {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    this.#db = new DatabaseSync(file);
    this.#db.exec(
      'PRAGMA locking_mode=EXCLUSIVE; PRAGMA journal_mode=DELETE; PRAGMA synchronous=FULL; PRAGMA secure_delete=ON;',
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

  /** 記録できない時は、英語の理由のままにせず、利用者にできることを書く */
  #write(one: () => unknown): void {
    try {
      one();
    } catch (e) {
      throw new Bad(unsaved(messageOf(e)));
    }
  }

  get<K extends Kind>(kind: K, id: string): Docs[K] | undefined {
    return this.#docs[kind].get(id);
  }

  all<K extends Kind>(kind: K, keep: (doc: Docs[K]) => boolean = () => true): Docs[K][] {
    return [...this.#docs[kind].values()].filter(keep);
  }

  put<K extends Kind>(kind: K, doc: Docs[K]): Docs[K] {
    if (this.#isDropped(kind, doc)) return doc;
    this.#write(() => this.#put.run(kind, doc.id, JSON.stringify(doc)));
    this.#docs[kind].set(doc.id, doc);
    return doc;
  }

  del(kind: Kind, id: string): void {
    this.#write(() => this.#del.run(kind, id));
    this.#docs[kind].delete(id);
  }

  #isDropped(kind: Kind, doc: Docs[Kind]): boolean {
    if (kind === 'project') return this.#dropped.has(doc.id) && !this.#docs.project.has(doc.id);
    return 'project' in doc && this.#dropped.has(doc.project);
  }

  /** この後に届く、このプロジェクトの記録を受け付けない */
  refuse(project: string): void {
    this.#dropped.add(project);
  }

  /** プロジェクトの記録を1回で消す。途中で落ちても、全部残るか、全部消えるかのどちらかになる */
  forget(project: string, keep: (doc: Place | Area) => boolean): void {
    const gone = OWNED.flatMap((kind) =>
      [...this.#docs[kind].values()]
        .filter((d) => d.project === project)
        .filter((d) => !((kind === 'place' || kind === 'area') && 'dir' in d && keep(d)))
        .map(({ id }) => ({ kind, id })),
    );
    this.#write(() => {
      this.#db.exec('BEGIN');
      try {
        for (const { kind, id } of gone) this.#del.run(kind, id);
        this.#db.exec('COMMIT');
      } catch (e) {
        this.#db.exec('ROLLBACK');
        throw e;
      }
    });
    for (const { kind, id } of gone) this.#docs[kind].delete(id);
  }

  /** 1から始まる通し番号。消した番号は使い直さない */
  next(name: string): number {
    const n = (this.#sequence.get(name) ?? 0) + 1;
    this.#sequence.set(name, n);
    const json = { id: SEQUENCE, ...Object.fromEntries(this.#sequence) };
    this.#write(() => this.#put.run('kv', SEQUENCE, JSON.stringify(json)));
    return n;
  }

  close(): void {
    this.#db.close();
  }
}
