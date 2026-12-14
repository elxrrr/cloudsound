import { test } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import worker from "../src/worker.js";
import { AudioFormatError, checkAudioName, inspectAudio } from "../public/admin-audio.js";

test("concurrent status reads share one cold quota snapshot", async () => {
  let queries = 0;
  const env = { DB: { prepare() {
    queries++;
    return { bind() { return this; }, async first() { return null; }, async all() { return { results: [] }; } };
  } } };
  const status = () => worker.fetch(new Request("https://example.test/api/status"), env, {});
  const responses = await Promise.all(Array.from({length: 8}, status));
  assert.ok(responses.every(r => r.ok));
  assert.equal(queries, 5);
  await status();
  assert.equal(queries, 5);
});

test("ISO timestamps expire after two hours across and within UTC days", () => {
  const db = new DatabaseSync(":memory:");
  db.exec(readFileSync(new URL("../migrations/0001_init.sql", import.meta.url), "utf8"));
  const sql = readFileSync(new URL("../src/worker.js", import.meta.url), "utf8");
  const queries = [...sql.matchAll(/"([^"]*FROM pending_uploads WHERE julianday\(created_at\)[^"]*)"/g)]
    .map(match => match[1].replace("'now'", "'2026-12-14 13:00:00'"));
  assert.equal(queries.length, 3);
  for (const date of ["13T23", "14T09", "14T11", "14T12"]) {
    db.prepare("INSERT INTO pending_uploads VALUES (?, 'mix', 'test', 100, ?)").run(date, `2026-12-${date}:00:00.000Z`);
  }
  assert.equal(db.prepare(queries[0]).get().pending_bytes, 200);
  assert.deepEqual(db.prepare(queries[1]).all().map(r => r.upload_id).sort(), ["13T23", "14T09"]);
  assert.equal(db.prepare(queries[2]).run().changes, 2);
  db.close();
});

test("Studio conversion, large index and clean format rejections", async t => {
  const dir = mkdtempSync(join(tmpdir(), "cloudsound-test-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const run = (...args) => execFileSync("ffmpeg", ["-loglevel", "error", ...args], {cwd: dir});
  const apple = execFileSync("ffmpeg", ["-hide_banner", "-encoders"], {encoding:"utf8"}).includes("aac_at ");
  const html = readFileSync(new URL("../public/admin.html", import.meta.url), "utf8");
  const command = html.match(/<code id="audioCommand">([^<]+)<\/code>/)[1];
  assert.equal(command, 'ffmpeg -i "input-mix.flac" -vn -c:a aac_at -aac_at_mode cvbr -b:a 256k -movflags +faststart "output-mix.m4a"');
  run("-f", "lavfi", "-i", "sine=frequency=440:duration=3", "-ac", "2", "input-mix.flac");
  if (apple) run(...command.replaceAll('"', '').split(" ").slice(1));
  else run("-i", "input-mix.flac", "-c:a", "aac", "-movflags", "+faststart", "output-mix.m4a");
  run("-i", "input-mix.flac", "-c:a", "alac", "-movflags", "+faststart", "lossless.m4a");
  run("-i", "output-mix.m4a", "-c", "copy", "slow.m4a");
  run("-stream_loop", "160", "-i", "output-mix.m4a", "-c", "copy", "-movflags", "+faststart", "long.m4a");
  const file = name => readFileSync(join(dir, name));
  let reads = 0;
  const inspect = bytes => inspectAudio(bytes.length, (at, n) => {
    reads++;
    return Uint8Array.from(bytes.subarray(at, at+n)).buffer;
  });
  checkAudioName("MIX.M4A");
  assert.throws(() => checkAudioName("mix.flac"), AudioFormatError);
  const mix = file("output-mix.m4a");
  assert.ok(Math.abs((await inspect(mix)).duration - 3) < 0.1);
  reads = 0;
  assert.ok((await inspect(file("long.m4a"))).duration > 450);
  assert.equal(reads, 2);
  for (const bad of [file("input-mix.flac"), file("lossless.m4a"), file("slow.m4a"), mix.subarray(0, -20), Buffer.alloc(64)]) {
    await assert.rejects(inspect(bad), AudioFormatError);
  }
});
