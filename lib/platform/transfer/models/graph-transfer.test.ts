import assert from 'node:assert/strict';
import { test } from 'node:test';
import { packGraph, unpackGraph } from './graph-transfer.ts';

test('a graph unpacks with its sharing, cycles, Maps, Sets, typed arrays and odd numbers as packed', () => {
  const shared = { name: 'shared', rows: new Float32Array([1.5, -2, 3]) };
  const root = {
    a: shared, b: [shared, shared.rows], map: new Map<string | typeof shared, typeof shared | number>([['k', shared], [shared, 2]]), set: new Set([shared, 'x']),
    odd: [Number.NaN, -0, Number.POSITIVE_INFINITY, undefined, null], missing: undefined, ints: new Uint32Array([7, 8]),
  };
  const back = unpackGraph(packGraph(root));
  assert.equal(back.b[0], back.a);
  assert.equal(back.b[1], back.a.rows);
  assert.deepEqual([...back.a.rows], [1.5, -2, 3]);
  assert.equal(back.map.get('k'), back.a);
  assert.equal(back.map.get(back.a), 2);
  assert.ok(back.set.has(back.a) && back.set.has('x'));
  assert.ok(Number.isNaN(back.odd[0]) && Object.is(back.odd[1], -0) && back.odd[2] === Number.POSITIVE_INFINITY && back.odd[3] === undefined && back.odd[4] === null);
  assert.ok('missing' in back && back.missing === undefined);
  assert.deepEqual([...back.ints], [7, 8]);
  type Loop = { at: number; self: Loop | null };
  const loop: Loop = { at: 1, self: null };
  loop.self = loop;
  const loopBack = unpackGraph(packGraph(loop));
  assert.equal(loopBack.self, loopBack);
});

test('an external crosses as its name, the receiver giving its own object; anything not plain data refuses to pack', () => {
  class Brush {
    draw = () => 1;
  }
  const brush = new Brush(), theirs = new Brush();
  const back = unpackGraph(packGraph<{ one: Brush; two: Brush[] }, Brush>({ one: brush, two: [brush] }, { externalOf: (value) => (value === brush ? 'round' : undefined) }), {
    external: (name) => (name === 'round' ? theirs : new Brush()),
  });
  assert.equal(back.one, theirs);
  assert.equal(back.two[0], theirs);
  assert.throws(() => packGraph({ b: brush }), /Brush isn't plain data/);
});
