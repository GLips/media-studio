import assert from 'node:assert/strict';
import { test } from 'node:test';
import { performance, toward } from './move.ts';

test('a call and an interrupted whip inherit each starting direction on every seek', () => {
  for (let start = -180; start <= 180; start++) {
    const pose = performance(start, [
      { at: 3, duration: 4, to: toward(80, 'decreasing', 40) },
      { at: 5, duration: 6, to: toward(26, 'decreasing') },
    ]);
    assert.equal(pose(5), (start + toward(80, 'decreasing', 40)(start)) / 2);
    const yaw = Array.from({ length: 49 }, (_, f) => pose(f / 4));
    assert.deepEqual(yaw, yaw.toSorted((a, b) => b - a));
    assert.equal(pose(5), yaw[20]);
  }
});
const mixPoint = (a: {x: number}, b: {x: number}, k: number) => ({ x: a.x + (b.x - a.x) * k });

test('an instantaneous arrival, a linked goal and a custom pose share the cue clock', () => {
  const arm = performance((f: number) => f, [{ at: 4, duration: 0, to: 8 }]);
  const hand = performance({x: 0}, [
    { at: 4, duration: 2, to: entry => ({x: entry.x + arm(4)}) },
  ], mixPoint);
  assert.equal(arm(2), 2);
  assert.deepEqual(hand(5), {x: 4});
  assert.deepEqual(hand(7), {x: 8});
  assert.throws(() => performance(0, [{ at: 4, duration: -1, to: 2 }]), /duration/);
});

test('changing a named move carries forward and backward references to its start and end', async () => {
  const { resolveMoveTimes, by } = await import('./move.ts');
  const clock = (duration: number) => resolveMoveTimes([
    { id: 'spin', at: {move: 'lift', edge: 'end', offset: 2}, duration: 3, to: by(360) },
    { id: 'lift', at: {cue: 'door', offset: -1}, duration, to: by(10) },
    { id: 'land', at: {move: 'spin', edge: 'start', offset: 4}, duration: 0, to: by(0) },
  ], {door: 11});
  assert.deepEqual(clock(5).map(m => m.at), [17, 10, 21]);
  assert.deepEqual(clock(9).map(m => m.at), [21, 10, 25]);
  assert.equal(performance(0, clock(9))(24), 370);
  assert.throws(() => resolveMoveTimes([{id:'loop', at:{move:'loop',edge:'end'}, duration:1}]), /Circular/);
});
test('interrupting a moving number or point preserves the incoming velocity and reaches the goal', () => {
  const moves = [{at: 0, duration: 10, to: 20}, {at: 5, duration: 10, to: 13}];
  const x = performance(0, moves);
  const dt = 1e-5;
  assert.ok(Math.abs((x(5+dt)-x(5-dt))/(2*dt) - 2) < .001);
  assert.equal(x(15), 13);
  const pt = performance({x: 0, y: 0}, [
    {at: 0, duration: 10, to:{x: 20,y: 10}}, {at: 5, duration: 10, to:{x: 0,y: 15}},
  ], (a,b,u) => ({x:a.x+(b.x-a.x)*u, y:a.y+(b.y-a.y)*u}));
  assert.ok(Math.abs((pt(5+dt).x-pt(5-dt).x)/(2*dt)-2) < .001);
  assert.ok(Math.abs((pt(5+dt).y-pt(5-dt).y)/(2*dt)-1) < .001);
  assert.deepEqual(pt(15), {x:0,y:15});
});

test('an interruption at the current value settles with incoming speed, while a passed directional limit holds', () => {
  const windup = {at: 0, duration: 10, to: 20};
  const settle = performance(0, [windup, {at: 5, duration: 4, to: 10}]);
  const stop = performance(0, [windup, {at: 5, duration: 4, to: toward(9, 'increasing')}]);
  const dt = 1e-5;
  assert.ok(Math.abs((settle(5 + dt) - settle(5)) / dt - 2) < .001);
  assert.equal(settle(9), 10);
  assert.equal(stop(5 + dt), 10);
  assert.equal(stop(9), 10);
});

test('a directed turn obeys its stops even with an overshooting ease or incoming speed away from the target', () => {
  const pose = performance(0, [
    { at: 0, duration: 10, to: -10 },
    { at: 3, duration: 20, to: toward(50, 'increasing', 8), ease: u => u + .5 * Math.sin(u * Math.PI * 4) },
  ]);
  const turn = Array.from({length: 201}, (_, i) => pose(3 + i / 10));
  assert.equal(turn[0], -3);
  assert.equal(turn.at(-1), 5);
  assert.deepEqual(turn, turn.toSorted((a, b) => a - b));
});
