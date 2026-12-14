// Prefer a padded episode number anywhere in a title, e.g. "summer_002".
// Avoid interpreting four-digit years as episodes. Keep ties newest first.
function episode(title) {
  const numbers = String(title).match(/\d+/g) || [];
  const match = numbers.find(n => n.length === 3) ?? numbers.find(n => n.length < 3);
  return match == null ? Infinity : Number(match);
}

export function orderMixes(rows, saved = []) {
  const byId = new Map(rows.map(row => [row.id, row]));
  const fixed = [];
  for (const id of saved) {
    if (byId.has(id)) fixed.push(byId.get(id));
    byId.delete(id);
  }
  // Insert new uploads in numeric order without moving manually placed
  // mixes relative to each other. Ignore deleted and unpublished IDs.
  const fresh = Array.from(byId.values(), row => ({ row, number: episode(row.title) }));
  fresh.sort((a,b) => a.number - b.number);
  const result = [];
  let i = 0;
  for (const row of fixed) {
    const n = episode(row.title);
    while (i < fresh.length && fresh[i].number < n) result.push(fresh[i++].row);
    result.push(row);
  }
  while (i < fresh.length) result.push(fresh[i++].row);
  return result;
}

export async function catalog(db, admin = false) {
  const [mixes, order] = await db.batch([
    db.prepare("SELECT * FROM mixes" + (admin ? "" : " WHERE published = 1") + " ORDER BY created_at DESC, id"),
    db.prepare("SELECT value FROM settings WHERE key = 'mix_order'"),
  ]);
  const manual = JSON.parse(order.results[0]?.value || "[]");
  return { rows: orderMixes(mixes.results, manual), manual };
}

export async function saveOrder(db, body) {
  const { ids, previous } = body || {};
  if (![ids, previous].every(list => Array.isArray(list) && list.every(id => typeof id === 'string')) ||
      ids.some(id => !id) || new Set(ids).size !== ids.length) return 400;
  // One atomic write. Never save an incomplete catalogue or overwrite a newer reorder.
  const result = await db.prepare(`
    INSERT INTO settings (key, value)
    SELECT 'mix_order', ?1
    WHERE COALESCE((SELECT value FROM settings WHERE key = 'mix_order'), '[]') = ?2
      AND (?1 = '[]' OR (
        (SELECT COUNT(*) FROM mixes) = json_array_length(?1)
        AND NOT EXISTS (SELECT value FROM json_each(?1) EXCEPT SELECT id FROM mixes)
      ))
    ON CONFLICT(key) DO UPDATE SET value = excluded.value
  `).bind(JSON.stringify(ids), JSON.stringify(previous)).run();
  return result.meta.changes ? 200 : 409;
}
