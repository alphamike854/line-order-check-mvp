// F-only read model; no changes to order parsing, financial balances, or risk calculation.
export const ROUNDING_LEVELS = Object.freeze([100, 500, 1000, 1500, 2000, 3000, 5000]);
const CODE_RE = /^\d{3}$/;
const safe = (number) => Number.isSafeInteger(number) && number >= 0;

export function permutations(code) {
  if (!CODE_RE.test(String(code ?? ''))) throw Error('INVALID_F_CODE');
  const [a, b, c] = code.split('');
  return [...new Set([a+b+c, a+c+b, b+a+c, b+c+a, c+a+b, c+b+a])].sort();
}

export function buildFRankings(rows) {
  if (!Array.isArray(rows)) throw Error('INVALID_SUMMARY_ROWS');
  const map = new Map();
  const seen = new Set();
  for (const row of rows) {
    if (String(row?.category) !== 'F') continue;
    const code = String(row?.code ?? '');
    const qty = Number(row?.order_total);
    if (!CODE_RE.test(code) || !safe(qty)) throw Error('INVALID_F_ROW');
    if (seen.has(code)) throw Error('DUPLICATE_F_CODE');
    seen.add(code);
    if (qty === 0) continue;
    const key = code.split('').sort().join('');
    const codes = permutations(key);
    if (codes.length !== 6 && codes.length !== 3) continue; // exclude three-of-a-kind
    if (!map.has(key)) map.set(key, { code:key, turns:codes.length, total:0, quantities:new Map() });
    const group = map.get(key);
    const next = group.total + qty;
    if (!safe(next)) throw Error('UNSAFE_F_TOTAL');
    group.total = next;
    group.quantities.set(code, qty);
  }
  return [...map.values()].map(group => ({
    code: group.code,
    turns: group.turns,
    total: group.total,
    average: group.total / group.turns,
    parts: permutations(group.code).map(code => ({ code, quantity:group.quantities.get(code) ?? 0 })),
  })).sort((a,b) => b.total-a.total || a.code.localeCompare(b.code));
}

// Presentation-only draft. Never use this to debit source balances or confirm transfers.
export function makeFLineDraft(group, granularity) {
  if (!ROUNDING_LEVELS.includes(granularity) || !group ||
      !CODE_RE.test(String(group.code)) ||
      ![3,6].includes(group.turns) ||
      permutations(group.code).length !== group.turns ||
      !safe(group.total)) throw Error('INVALID_F_DRAFT');
  const perCode = Math.floor(group.total / group.turns / granularity) * granularity;
  const transferTotal = perCode * group.turns;
  if (!safe(transferTotal)) throw Error('UNSAFE_F_DRAFT_TOTAL');
  return { perCode, transferTotal, difference:group.total-transferTotal,
    text:perCode>0 ? `${group.code}=${perCode}x${group.turns}กลับ` : null };
}
