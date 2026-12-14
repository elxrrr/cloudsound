// Shared by Studio and the Worker. Read the fast-start index, never the full mix.
export class AudioFormatError extends Error {}
const invalid = "Choose an AAC-LC .m4a file made with the FFmpeg command below.";
function check(ok, message = invalid) {
  if (!ok) throw new AudioFormatError(message);
}

export function checkAudioName(name) {
  check(typeof name === "string" && /\.m4a$/i.test(name));
}

function tag(view, offset) {
  return String.fromCharCode(view.getUint8(offset), view.getUint8(offset + 1),
    view.getUint8(offset + 2), view.getUint8(offset + 3));
}

// ISO BMFF boxes may use a 64-bit size for long mixes.
function box(view, start, limit) {
  check(start + 8 <= limit && start + 8 <= view.byteLength);
  let size = view.getUint32(start);
  const type = tag(view, start + 4);
  const data = start + (size === 1 ? 16 : 8);
  check(data <= limit && data <= view.byteLength);
  if (size === 1) size = Number(view.getBigUint64(start + 8));
  const end = start + size;
  check(end >= data && end <= limit);
  return { type, data, end };
}

function child(view, parent, type, skip = 0) {
  let found;
  for (let at = parent.data + skip; at < parent.end;) {
    const item = box(view, at, parent.end);
    if (item.type === type) {
      check(!found, "Use a single audio track with no video or extra tracks.");
      found = item;
    }
    at = item.end;
  }
  check(found);
  return found;
}

// MPEG-4 descriptor lengths are encoded as one to four 7-bit groups.
function descriptor(view, at, end, expected) {
  check(at < end && view.getUint8(at++) === expected);
  let size = 0;
  for (let i = 0; i < 4; i++) {
    check(at < end);
    const n = view.getUint8(at++);
    size = size * 128 + (n & 127);
    if (!(n & 128)) {
      check(at + size <= end);
      return { data: at, end: at + size };
    }
  }
  throw new AudioFormatError(invalid);
}

function checkTrack(view, moov, payloadSize) {
  const track = child(view, moov, "trak");
  const media = child(view, track, "mdia");
  const handler = child(view, media, "hdlr");
  check(handler.data + 12 <= handler.end && tag(view, handler.data + 8) === "soun");
  const table = child(view, child(view, media, "minf"), "stbl");
  const stsd = child(view, table, "stsd");
  check(stsd.data + 8 <= stsd.end && view.getUint32(stsd.data + 4) === 1);
  const sample = box(view, stsd.data + 8, stsd.end);
  check(sample.type === "mp4a" && sample.end === stsd.end, "This M4A does not contain AAC audio. Convert the FLAC first.");
  const esds = child(view, sample, "esds", 28);
  const es = descriptor(view, esds.data + 4, esds.end, 3);
  check(es.data + 3 <= es.end && !(view.getUint8(es.data + 2) & 0xe0));
  const decoder = descriptor(view, es.data + 3, es.end, 4);
  check(decoder.data + 13 <= decoder.end && view.getUint8(decoder.data) === 0x40);
  const config = descriptor(view, decoder.data + 13, decoder.end, 5);
  check(config.data + 2 <= config.end && (view.getUint8(config.data) >> 3) === 2,
    "Use AAC-LC audio. Convert the FLAC with the command below.");
  const sizes = child(view, table, "stsz");
  check(sizes.data + 12 <= sizes.end);
  const count = view.getUint32(sizes.data + 8);
  const fixed = view.getUint32(sizes.data + 4);
  check(count > 0);
  let sampleBytes = fixed * count;
  if (!fixed) {
    check(sizes.data + 12 + count * 4 === sizes.end);
    for (let pos = sizes.data + 12; pos < sizes.end; pos += 4) {
      sampleBytes += view.getUint32(pos);
    }
  }
  check(sampleBytes === payloadSize, "The audio length disagrees with the M4A index. Convert the original FLAC again.");

  // Movie duration includes the edit list that trims AAC encoder priming.
  const mvhd = child(view, moov, "mvhd");
  check(mvhd.data < mvhd.end && view.getUint8(mvhd.data) <= 1);
  const wide = view.getUint8(mvhd.data) === 1;
  const offset = mvhd.data + (wide ? 20 : 12);
  check(offset + (wide ? 12 : 8) <= mvhd.end);
  const ticks = wide ? Number(view.getBigUint64(offset + 4)) : view.getUint32(offset + 4);
  const duration = ticks / view.getUint32(offset);
  check(Number.isFinite(duration) && duration > 0);
  return duration;
}

export async function inspectAudio(size, read) {
  check(Number.isSafeInteger(size) && size >= 32);
  const prefix = Math.min(size, 65536);
  let view = new DataView(await read(0, prefix));
  const brand = box(view, 0, size);
  check(brand.type === "ftyp" && brand.data + 4 <= brand.end && tag(view, brand.data) === "M4A ");
  const moov = box(view, brand.end, size);
  check(moov.type === "moov", "This file is not ready for streaming. Convert it with +faststart.");
  // A 16 MiB index fits over 20 hours of ordinary 44.1 kHz AAC sample sizes.
  check(moov.end <= 16 * 1024 * 1024, "The M4A index is too large. Split the mix or remove embedded artwork.");
  const needed = Math.min(size, moov.end + 32);
  if (needed > prefix) {
    const bytes = new Uint8Array(needed);
    bytes.set(new Uint8Array(view.buffer));
    bytes.set(new Uint8Array(await read(prefix, needed - prefix)), prefix);
    view = new DataView(bytes.buffer);
  }
  let audio = box(view, moov.end, size);
  if (audio.type === "free") audio = box(view, audio.end, size);
  check(audio.type === "mdat" && audio.end === size && audio.end > audio.data,
    "The M4A audio is missing or incomplete. Convert the original FLAC again.");
  const duration = checkTrack(view, moov, audio.end - audio.data);
  return { duration, bitrate: Math.round((audio.end - audio.data) * 8 / duration / 1000) };
}
