import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";
import { catalog, orderMixes, saveOrder } from "../src/mix-order.js";

const ids = rows => rows.map(r => r.id);

test("episodes sort across names and formats without disturbing ties and specials", () => {
  const rows = ["mix_010","live summer 2026","club_003","001 intro","mix2","sunset_002","special"]
    .map((title,id)=>({title,id}));
  assert.deepEqual(ids(orderMixes(rows)), [3,4,5,2,0,1,6]);
  assert.deepEqual(ids(orderMixes(rows,[2,3,79])), [4,5,2,3,0,1,6]);
});

test("custom order persists, omits drafts publicly and accepts later uploads or reset", async t => {
  const sql = new DatabaseSync(":memory:");
  t.after(()=>sql.close());
  sql.exec(readFileSync(new URL("../migrations/0001_init.sql",import.meta.url),"utf8"));
  const db = {
    prepare(text) {
      const stmt = sql.prepare(text);
      return {
        bind(...args) { return {run:()=>({meta:stmt.run(...args)})}; },
        all:()=>({results:stmt.all()})
      };
    },
    batch: list=>list.map(s=>s.all())
  };
  const add=(id,pub=1)=>sql.prepare("INSERT INTO mixes (id,slug,title,created_at,updated_at,published) VALUES(?,?,?,'now','now',?)").run(id,id,'mix_'+id,pub);
  add('004');add('001');add('003',0);
  assert.deepEqual(ids((await catalog(db)).rows),['001','004']);
  const manual=['004','003','001'];
  for(const bad of [null,{}, {ids:['001','001','004'],previous:[]}])assert.equal(await saveOrder(db,bad),400);
  for(const bad of [['001'],['004','001','xx']])assert.equal(await saveOrder(db,{ids:bad,previous:[]}),409);
  assert.equal(await saveOrder(db,{ids:manual,previous:[]}),200);
  assert.deepEqual(ids((await catalog(db,true)).rows),manual);
  assert.deepEqual(ids((await catalog(db)).rows),['004','001']);
  assert.equal(await saveOrder(db,{ids:[],previous:[]}),409);
  add('002');
  assert.deepEqual(ids((await catalog(db)).rows),['002','004','001']);
  sql.exec("DELETE FROM mixes WHERE id='003'");
  assert.equal(await saveOrder(db,{ids:[],previous:manual}),200);
  assert.deepEqual(ids((await catalog(db)).rows),['001','002','004']);
});
