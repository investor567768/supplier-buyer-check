// Supplier comparison: pick the safest supplier for one order, and say why each other one lost.
// Plain script so the page can load it with <script src="rank.js"> and the tests can run it in Node.
(function (g) {
  const CLASS = v => /^STOP/.test(v) ? 0 : /^VERIFY/.test(v) ? 1 : 2;
  const SERIOUS = ['stop', 'mismatch'];
  const OPEN = ['check', 'unverified', 'not_found'];
  const areas = (r, sts) => [...new Set(r.findings.filter(f => sts.includes(f.status)).map(f => f.area))];
  const price = r => { const p = Number(r.input && r.input.unit_price); return Number.isFinite(p) && p > 0 ? p : Infinity; };
  const nameOf = r => (r.input && r.input.supplier) || 'This supplier';
  const list = a => a.length <= 3 ? a.join(', ') : a.slice(0, 3).join(', ') + ` and ${a.length - 3} more`;

  function rankSuppliers(results) {
    const rs = (results || []).filter(r => r && Array.isArray(r.findings));
    const sorted = [...rs].sort((a, b) => CLASS(b.verdict) - CLASS(a.verdict) || (b.score ?? 0) - (a.score ?? 0) || price(a) - price(b));
    const ranked = sorted.map((r, i) => ({ supplier: nameOf(r), verdict: r.verdict, score: r.score ?? null, place: i + 1, checked_at: r.checked_at }));
    if (!sorted.length) return { ranked, pick: null, why: 'No suppliers to compare yet.', others: [] };
    const top = sorted[0];
    if (CLASS(top.verdict) === 0) {
      return { ranked, pick: null, why: `None of these ${rs.length} suppliers should be paid: every one has a serious problem. Find another supplier.`,
        others: sorted.map(r => ({ supplier: nameOf(r), why: `Serious problem: ${list(areas(r, ['stop'])) || 'see its report'}.` })) };
    }
    const topOpen = areas(top, OPEN), topSerious = areas(top, SERIOUS);
    let why = CLASS(top.verdict) === 2
      ? `${nameOf(top)} is the safest choice: identity confirmed, no sanctions match and no serious problem found.`
      : `${nameOf(top)} is the best of these, but it is not cleared: verify ${list(topSerious.length ? topSerious : topOpen) || 'the open points'} before paying.`;
    if (topOpen.length && CLASS(top.verdict) === 2) why += ` Still ask about: ${list(topOpen)}.`;
    if (rs.length === 1) why += ' Add another supplier to compare.';
    const others = sorted.slice(1).map(r => {
      const c = CLASS(r.verdict);
      let w;
      if (c < CLASS(top.verdict)) {
        const bad = areas(r, c === 0 ? ['stop'] : SERIOUS);
        w = c === 0 ? `Do not pay: ${list(bad) || 'serious problem'}.` : `Needs verifying first: ${list(bad.length ? bad : areas(r, OPEN)) || 'open points'}.`;
      } else if ((r.score ?? 0) < (top.score ?? 0)) {
        w = `Same recommendation, but more open points (${areas(r, OPEN).length} against ${topOpen.length}): ${list(areas(r, OPEN).filter(a => !topOpen.includes(a))) || list(areas(r, OPEN))}.`;
      } else if (price(r) > price(top)) {
        w = `Same checks, higher unit price ($${price(r)} against $${price(top)}).`;
      } else w = 'Tied on every check. Choose on price, terms or a sample.';
      return { supplier: nameOf(r), why: w };
    });
    return { ranked, pick: { supplier: nameOf(top), verdict: top.verdict, checked_at: top.checked_at }, why, others };
  }
  g.rankSuppliers = rankSuppliers;
})(typeof window !== 'undefined' ? window : globalThis);
