import { test } from 'node:test';
import assert from 'node:assert/strict';
import { investigate, ownReason } from '../api/check.js';

// Fake Telegraph, GLEIF (records and Level 2 ownership) and the second sanctions provider.
// Nothing is bought in tests.
const SUP = { lei: '5493000SUPPLIER00001', name: 'Ningbo Example Pump Co., Ltd.', country: 'CN', city: 'Ningbo' };
const rec = (lei, name, country = 'CN') => ({ id: lei, attributes: { entity: { legalName: { name }, status: 'ACTIVE', legalAddress: { country, city: 'X' }, registeredAs: 'REG-' + lei.slice(-4) } } });

function mock({ direct, ultimate, sanctionedNames = [], nearNames = [], gleifDown = false, sanctionsDownFor = [] }) {
  const seen = [];
  globalThis.fetch = async (u, opts = {}) => {
    u = String(u);
    seen.push(u);
    if (u.includes('praman-desk.vercel.app')) {
      const name = decodeURIComponent(new URL(u).searchParams.get('name') || '');
      if (sanctionsDownFor.includes(name)) throw new Error('down');
      const matched = sanctionedNames.includes(name), near = nearNames.includes(name);
      return { ok: true, status: 200, json: async () => ({ matched, near_miss: near, verdict: matched ? 'BLOCK' : near ? 'REVIEW' : 'CLEAR', matches: matched ? [{ matched_name: name.toUpperCase() }] : [], lists: ['US Treasury OFAC SDN'] }) };
    }
    if (u.includes('api.gleif.org')) {
      const m = u.match(/lei-records\/([A-Z0-9]{20})\/(direct|ultimate)-parent(-reporting-exception)?$/);
      if (m) {
        if (gleifDown) return { ok: false, status: 503, json: async () => ({}) };
        const spec = m[2] === 'direct' ? direct : ultimate;
        if (m[3]) return spec && spec.reason ? { ok: true, status: 200, json: async () => ({ data: { type: 'reporting-exceptions', attributes: { lei: SUP.lei, category: m[2].toUpperCase() + '_ACCOUNTING_CONSOLIDATION_PARENT', reason: spec.reason } } }) } : { ok: false, status: 404, json: async () => ({}) };
        if (spec && spec.lei) return { ok: true, status: 200, json: async () => ({ data: rec(spec.lei, spec.name, spec.country) }) };
        return { ok: false, status: 404, json: async () => ({ errors: [{ status: '404' }] }) };
      }
      return { ok: true, status: 200, json: async () => ({ data: [rec(SUP.lei, SUP.name, SUP.country)] }) };
    }
    const b = JSON.parse(opts.body);
    const result = {
      CORPORATE_REGISTRY_LOOKUP_GENERAL: { legal_name: SUP.name, registration_id: 'REG-0001', active: true, jurisdiction: 'CN' },
      SANCTIONS_SCREENING_MATCH_GENERAL: { matched: false, lists: ['OFAC SDN'] },
      URL_SAFE_GENERAL: { verdict: 'clean' },
    }[b.intent];
    return { ok: true, status: 200, text: async () => JSON.stringify({ miner_name: 'm', result, result_shape: 'intent', cost_usd: 0.02, fulfillment: { status: 'complete', payments: [] } }) };
  };
  return seen;
}
const input = { supplier: SUP.name, country: 'China', city: 'Ningbo', website: 'www.examplepump.cn', quantity: '1000', unit_price: '10', deposit_pct: '30', claimed_monthly_capacity: '5000', deadline_days: '60' };
const area = (r, a) => r.findings.find(f => f.area === a);

test('owner on a sanctions list: STOP, even though the supplier itself is clear', async () => {
  const P = { lei: '5493000PARENT0000001', name: 'Sanctioned Holding Group Ltd', country: 'HK' };
  mock({ direct: P, ultimate: P, sanctionedNames: [P.name] });
  const r = await investigate(input, 'k');
  assert.equal(area(r, 'Sanctions, second opinion').status, 'ok');
  assert.equal(area(r, 'Ownership').status, 'ok');
  assert.match(area(r, 'Ownership').text, /Sanctioned Holding Group Ltd \(LEI 5493000PARENT0000001, HK\), its direct parent and ultimate parent/);
  assert.equal(area(r, 'Owner sanctions').status, 'stop');
  assert.match(area(r, 'Owner sanctions').text, /50%/);
  assert.equal(r.verdict, 'STOP');
  assert.equal(r.purchase.decision, 'blocked');
  assert.equal(r.ownership.owners[0].sanctions.matched, true);
});

test('clean owner: both parents named and screened, payment can proceed', async () => {
  mock({ direct: { lei: '5493000DIRECT0000001', name: 'Example Pump Holdings Ltd', country: 'HK' }, ultimate: { lei: '5493000ULTIMATE00001', name: 'Example Industrial Group plc', country: 'GB' } });
  const r = await investigate(input, 'k');
  assert.equal(area(r, 'Owner sanctions').status, 'ok');
  assert.match(area(r, 'Owner sanctions').text, /owners: Example Pump Holdings Ltd; Example Industrial Group plc/);
  assert.equal(r.ownership.owners.length, 2);
  assert.equal(r.verdict, 'PROCEED WITH STANDARD CARE');
});

test('owner is a near match: VERIFY FIRST, never clean', async () => {
  const P = { lei: '5493000PARENT0000002', name: 'Rosoboron Trading Ltd', country: 'AE' };
  mock({ direct: P, ultimate: P, nearNames: [P.name] });
  const r = await investigate(input, 'k');
  assert.equal(area(r, 'Owner sanctions').status, 'check');
  assert.equal(r.verdict, 'VERIFY FIRST');
});

test('no parent, owned by private individuals: says so and asks who, without blocking', async () => {
  mock({ direct: { reason: 'NATURAL_PERSONS' }, ultimate: { reason: 'NATURAL_PERSONS' } });
  const r = await investigate(input, 'k');
  assert.equal(area(r, 'Ownership').status, 'check');
  assert.match(area(r, 'Ownership').text, /private individuals/);
  assert.equal(area(r, 'Owner sanctions'), undefined);
  assert.equal(r.verdict, 'PROCEED WITH STANDARD CARE');
});

test('widely held company with no controller is reported as ok', async () => {
  mock({ direct: { reason: 'NO_KNOWN_PERSON' }, ultimate: { reason: 'NO_KNOWN_PERSON' } });
  const r = await investigate(input, 'k');
  assert.equal(area(r, 'Ownership').status, 'ok');
});

test('GLEIF ownership records unreachable: shown as not checked, does not change the verdict', async () => {
  mock({ gleifDown: true });
  const r = await investigate(input, 'k');
  assert.equal(area(r, 'Ownership').status, 'unverified');
  assert.equal(r.verdict, 'PROCEED WITH STANDARD CARE');
});

test('owner could not be screened: not checked, never called clean', async () => {
  const P = { lei: '5493000PARENT0000003', name: 'Quiet Holdings Ltd', country: 'SG' };
  mock({ direct: P, ultimate: P, sanctionsDownFor: [P.name] });
  const r = await investigate(input, 'k');
  assert.equal(area(r, 'Owner sanctions').status, 'unverified');
});

test('no confirmed LEI: ownership marked not found and no ownership calls are made', async () => {
  const seen = mock({});
  const r = await investigate({ ...input, country: 'Brazil' }, 'k');
  assert.equal(area(r, 'Ownership').status, 'not_found');
  assert.equal(seen.filter(u => /-parent/.test(u)).length, 0);
  assert.equal(r.ownership, null);
});

test('opt-out reasons are explained in plain words', () => {
  assert.match(ownReason('NON_CONSOLIDATING'), /does not consolidate/);
  assert.match(ownReason('LEGAL_OBSTACLES'), /declined to disclose/);
  assert.equal(ownReason(null), null);
});
