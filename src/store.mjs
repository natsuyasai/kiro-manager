// 台帳。SQLiteのファイル1つに、種類・番号・中身(JSON)で保存する。書いた時点でディスクに残る。
import { DatabaseSync } from 'node:sqlite'; import fs from 'node:fs'; import path from 'node:path';
export class Store {
  constructor(file) {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    this.db = new DatabaseSync(file);
    this.db.exec('PRAGMA locking_mode=EXCLUSIVE; PRAGMA journal_mode=DELETE; PRAGMA synchronous=FULL;');
    this.db.exec('BEGIN EXCLUSIVE; CREATE TABLE IF NOT EXISTS doc(kind TEXT, id TEXT, json TEXT NOT NULL, PRIMARY KEY(kind,id)); COMMIT;');   // 2つ目の起動はここで失敗する
    this.up = this.db.prepare('INSERT INTO doc(kind,id,json) VALUES(?,?,?) ON CONFLICT(kind,id) DO UPDATE SET json=excluded.json');
    this.rm = this.db.prepare('DELETE FROM doc WHERE kind=? AND id=?'); this.m = new Map();
    for (const r of this.db.prepare('SELECT kind,id,json FROM doc ORDER BY rowid').all()) this.kind(r.kind).set(r.id, JSON.parse(r.json));
  }
  kind(k) { if (!this.m.has(k)) this.m.set(k, new Map()); return this.m.get(k); }
  get(k, id) { return this.kind(k).get(id); }
  all(k, f = () => true) { return [...this.kind(k).values()].filter(f); }
  put(k, d) { this.kind(k).set(d.id, d); this.up.run(k, d.id, JSON.stringify(d)); return d; }
  del(k, id) { this.kind(k).delete(id); this.rm.run(k, id); }
  next(k) { const c = this.get('kv', 'seq') || { id: 'seq' }; c[k] = (c[k] || 0) + 1; this.put('kv', c); return c[k]; }
  close() { this.db.close(); }
}
