import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const ctx = {};
vm.runInNewContext(readFileSync(new URL('../rank.js', import.meta.url), 'utf8'), ctx);
const { rankSuppliers } = ctx;

const f = (area, status) => ({ area, status, text: '', source: '' });
const r = (supplier, verdict, score, findings, unit_price = 10) => ({ input: { supplier, unit_price }, verdict, score, findings, checked_at: supplier });

test('a cleared supplier beats one that needs verifying, even with a lower score', () => {
  const a = r('A Ltd', 'VERIFY FIRST', 20, [f('Registration number', 'mismatch')]);
  const b = r('B Ltd', 'PROCEED WITH STANDARD CARE', 9, [f('Legal Entity Identifier', 'ok'), f('Ownership', 'check')]);
  const out = rankSuppliers([a, b]);
  assert.equal(out.pick.supplier, 'B Ltd');
  assert.match(out.why, /B Ltd is the safest choice/);
  assert.match(out.why, /Still ask about: Ownership/);
  assert.match(out.others[0].why, /Needs verifying first: Registration number/);
  assert.equal(out.ranked.map(x => x.place).join(','), '1,2');
});

test('every supplier has a serious problem: no pick', () => {
  const out = rankSuppliers([r('A', 'STOP', 1, [f('Sanctions', 'stop')]), r('B', 'STOP', 5, [f('Owner sanctions', 'stop')])]);
  assert.equal(out.pick, null);
  assert.match(out.why, /None of these 2 suppliers should be paid/);
  assert.match(out.others.map(o => o.why).join(' '), /Owner sanctions/);
});

test('a STOP supplier loses to any other, and says why', () => {
  const out = rankSuppliers([r('Bad', 'STOP', 30, [f('Payment beneficiary', 'stop')]), r('Ok', 'VERIFY FIRST', 2, [f('Ownership', 'check')])]);
  assert.equal(out.pick.supplier, 'Ok');
  assert.match(out.why, /not cleared: verify Ownership/);
  assert.match(out.others[0].why, /Do not pay: Payment beneficiary/);
});

test('same verdict and score: the lower unit price wins, and the loser is told why', () => {
  const out = rankSuppliers([r('Dear', 'PROCEED WITH STANDARD CARE', 9, [], 12), r('Cheap', 'PROCEED WITH STANDARD CARE', 9, [], 10)]);
  assert.equal(out.pick.supplier, 'Cheap');
  assert.match(out.others[0].why, /higher unit price \(\$12 against \$10\)/);
});

test('same verdict, lower score: the loser lists its extra open points', () => {
  const out = rankSuppliers([r('A', 'PROCEED WITH STANDARD CARE', 12, [f('Ownership', 'check')]), r('B', 'PROCEED WITH STANDARD CARE', 6, [f('Ownership', 'check'), f('Manufacturer or trader', 'check')])]);
  assert.equal(out.pick.supplier, 'A');
  assert.match(out.others[0].why, /more open points \(2 against 1\): Manufacturer or trader/);
});

test('one supplier only: picked, and asked to add another; empty list handled', () => {
  assert.match(rankSuppliers([r('Solo', 'PROCEED WITH STANDARD CARE', 9, [])]).why, /Add another supplier to compare/);
  assert.equal(rankSuppliers([]).pick, null);
});
