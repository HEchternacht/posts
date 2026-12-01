// suggest.mjs — " — did you mean "x"?" for typos (Levenshtein ≤ max(2, len/3)), and accent-free word search.
export function suggest(word, options) {
  const lev = (a, b) => {
    const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
    for (let j = 1; j <= b.length; j++) d[0][j] = j;
    for (let i = 1; i <= a.length; i++)
      for (let j = 1; j <= b.length; j++)
        d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    return d[a.length][b.length];
  };
  const best = options.filter((o) => o != null).map((o) => [o, lev(String(word).toLowerCase(), String(o))]).sort((a, b) => a[1] - b[1])[0];
  return best && best[1] <= Math.max(2, String(word).length / 3) ? ` — did you mean "${best[0]}"?` : "";
}

export const norm = (s) => String(s ?? "").toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "");

/** score items {id, name, tags, description} against words: exact 5, partial 3, description 1 */
export function rank(items, q) {
  const words = norm(q).split(/[\s,]+/).filter(Boolean);
  return items.map((a) => {
    const hay = [a.id, a.name, ...(a.tags ?? [])].map(norm), desc = norm(a.description);
    let score = 0;
    for (const w of words) {
      if (hay.some((h) => h === w)) score += 5;
      else if (hay.some((h) => h.includes(w) || (w.length > 3 && w.includes(h)))) score += 3;
      else if (desc.includes(w)) score += 1;
    }
    return { ...a, score };
  }).filter((a) => !words.length || a.score > 0).sort((a, b) => b.score - a.score || String(a.id).localeCompare(String(b.id)));
}
