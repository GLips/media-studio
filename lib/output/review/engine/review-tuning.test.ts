import assert from 'node:assert/strict';
import { execFile, execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { promisify } from 'node:util';
import { renderFileStamp } from '#lib/output/render/engine/render-snapshot.ts';
import { withStudioTemp } from '#lib/platform/temp/engine/studio-temp.ts';
import { musicReelTuning, musicReelTuningRound } from '#lib/platform/tuning/models/tuning-music-reel-fixture.ts';
import { responseCurveKnob } from '#lib/platform/tuning/models/response-curve.ts';
import type { TuningChange, TuningRoundKey, TuningSeen } from '#lib/platform/tuning/models/tuning.ts';
import { reviewDecisionOpenNotes } from '../models/review-decisions.ts';
import { reviewTuningHandoff } from '../models/review-tuning-handoff.ts';
import { landingChanges } from '../models/review-tuning-arrival.ts';
import { applyReviewOps, readReviewFile } from './review-file.ts';
import { tuningReview } from './review-tuning.ts';
import { waitForReviewChange } from './review-watch.ts';

const { current: { round, values }, original } = musicReelTuningRound;
const moved = { ...values, 'turn.reveal': 28 / 15 };
const seen: TuningSeen = { side: 'A', quality: 'proxy', frame: 90 };
const location = (dir: string) => ({ dir, project: round.project, checkout: 'main' });
const source = (key: TuningRoundKey = round) => ({ round: key, tuning: musicReelTuning, epoch: () => key.epoch });
const op = (expectedRevision: number, operationId: string, change: TuningChange) => ({ round, expectedRevision, operationId, change });
const cli = (dir: string, ...flags: string[]) => execFileSync(process.execPath, ['cli/studio.ts', 'review', 'tune', dir, ...flags], { encoding: 'utf8', env: { ...process.env, TMPDIR: dir } });

test('opening costs no record, two first writers elect one decision and a fresh CLI reads the landing', () =>
  withStudioTemp('review-tune-election', async dir => {
    const review = tuningReview(location(dir), source());
    assert.equal((await review.read(round)).state, 'available');
    assert.equal(cli(dir).trim(), 'No landings yet.');
    assert.equal(existsSync(join(dir, 'review')), false);
    const program = `
      import { musicReelTuning as tuning } from '#lib/platform/tuning/models/tuning-music-reel-fixture.ts';
      import { tuningReview } from '#lib/output/review/engine/review-tuning.ts';
      const [at, op] = process.argv.slice(1).map(s => JSON.parse(s));
      const review = tuningReview(at, {round: op.round, tuning, epoch: () => op.round.epoch});
      console.log((await review.write(op)).result);
    `;
    const first = op(0, 'first', { kind: 'land', values: moved });
    const race = await Promise.all(['first', 'second'].map(operationId => promisify(execFile)(process.execPath,
      ['--input-type=module', '-e', program, JSON.stringify(location(dir)), JSON.stringify({ ...first, operationId })])));
    assert.deepEqual(race.map(r => r.stdout.trim()).toSorted(), ['conflict', 'saved']);
    const winner = race[0].stdout.trim() === 'saved' ? first : { ...first, operationId: 'second' };
    const file = readReviewFile(dir);
    assert.equal(file.decisions.length, 1);
    assert.deepEqual((await review.read(round)).current.values, moved);
    assert.equal((await review.write(winner)).result, 'saved');
    assert.equal(readReviewFile(dir).revision, file.revision);
    await assert.rejects(review.write({ ...winner, change: { kind: 'land', values } }), /operation ID/);
    assert.match(cli(dir).split('\n')[0], /2 frames earlier · scene end unchanged · landed, unsigned/);
    // SAFETY: this invokes the real tune --json command and checks its response below.
    const printed = JSON.parse(cli(dir, '--json')) as { rounds: ReturnType<typeof reviewTuningHandoff> };
    assert.deepEqual(printed.rounds[0].current.values, moved);
    const options = { projectDir: dir, name: 'baker', settleMs: 0, timeoutMs: 10 };
    const burst = await waitForReviewChange(options);
    assert.ok('acts' in burst);
    assert.deepEqual(burst.acts.map(a => a.event.kind), ['landed']);
    assert.deepEqual(await waitForReviewChange(options), { timeout: true });
  }));

test('a live point note freezes A with its frame grab while B changes, keeps, compares and signs', () =>
  withStudioTemp('review-tune-note', async dir => {
    const at = location(dir), review = tuningReview(at, source());
    const note = { op: 'thread.add' as const, id: 'notea1', kind: 'fix' as const, text: 'This entrance, but earlier',
      anchor: { on: 'project' as const, point: { x: 0.3, y: 0.5 } }, image: Uint8Array.of(1, 2),
      context: { snapshot: { round, values, revision: 0 }, seen, target: 'after' }, expectedRevision: 0, operationId: 'pin' };
    await assert.rejects(review.addNote({ ...note, text: ' ' }), /text/);
    assert.deepEqual(readReviewFile(dir).decisions, []);
    await review.addNote(note);
    await review.write(op(1, 'move', { kind: 'land', values: moved }));
    assert.equal((await review.addNote(note)).view.current.revision, 2);
    const take = { key: 'earlier', label: 'Earlier', values: moved };
    await review.write(op(2, 'freeze', { kind: 'keep', take }));
    const pinned = { ...note, id: 'notea2', expectedRevision: 3, operationId: 'pin-again' };
    await review.addNote(pinned);
    const pair = { kind: 'pair', a: original, b: take } as const;
    assert.deepEqual((await review.write(op(4, 'compare', { ...pair, answer: 'indistinguishable' }))).view.current.values, moved);
    const noteOnA = readReviewFile(dir).threads[1].anchor;
    assert.deepEqual(noteOnA.tuning, note.context);
    assert.ok(noteOnA.on === 'decision' && noteOnA.image);
    assert.deepEqual(noteOnA.point, note.anchor.point);
    assert.deepEqual([...readFileSync(join(dir, noteOnA.image))], [1, 2]);
    await assert.rejects(review.write(op(5, 'wrong-side', { kind: 'sign', values, seen })), /land the viewed/);
    assert.equal((await review.write(op(4, 'stale-sign', { kind: 'sign', values: moved, seen }))).result, 'conflict');
    await review.write(op(5, 'use-1', { ...pair, answer: 'a' }));
    const signed = await review.write(op(6, 'sign', { kind: 'sign', values, seen }));
    const file = readReviewFile(dir), [d] = file.decisions;
    assert.equal(signed.view.state, 'decided');
    assert.deepEqual(d.decided?.tuning?.snapshot, signed.view.current);
    assert.deepEqual(file.signoffs, []);
    assert.equal(reviewDecisionOpenNotes(d, file.threads).length, 2);
    assert.deepEqual(d.tuning?.kept, [take]);
    assert.equal((await review.write(op(7, 'late', { kind: 'land', values: moved }))).result, 'conflict');
    assert.match(cli(dir), /Note #notea2 · open · A, proxy, frame 90/);
  }));

test('sign first, keep legacy approvals, attach certified bytes and start a fresh source epoch', () =>
  withStudioTemp('review-tune-sign', async dir => {
    const at = location(dir), legacy = { on: 'plan', scene: 'turn', hash: 'plan-v1', texts: {}, at: '2026-01-01' } as const;
    mkdirSync(join(dir, 'out'));
    const path = 'out/video.mp4';
    writeFileSync(join(dir, path), 'reviewed bytes');
    const bytes = () => ({ on: 'render' as const, path, hash: renderFileStamp(join(dir, path)).hash });
    applyReviewOps(at, [{ op: 'signoff', signoff: legacy }, { op: 'decision.put', id: 'common', decision: { topic: 'costume', question: 'Hat?',
      choose: 'one', candidates: ['yes', 'no'].map(key => ({ key, label: key, meta: {} })) } }], 'reviewer');
    const epochFile = join(dir, 'source.txt');
    writeFileSync(epochFile, round.epoch);
    const epoch = () => readFileSync(epochFile, 'utf8');
    const review = tuningReview(at, { ...source(), epoch, reviewedRender: bytes });
    const judged = { ...seen, quality: 'checked' as const, imageHash: bytes().hash };
    const sign = op(0, 'sign-first', { kind: 'sign', values, seen: judged });
    const signed = await review.write(sign);
    await review.write(sign);
    const file = readReviewFile(dir);
    assert.deepEqual(file.signoffs[0], legacy);
    assert.ok(file.signoffs[1].on === 'render');
    assert.deepEqual(file.signoffs[1].tuning?.snapshot, signed.view.current);
    assert.deepEqual(file.decisions[0].topic, 'costume');
    writeFileSync(epochFile, 'new-source');
    await assert.rejects(review.write(sign), /source changed/);
    const nextKey = { ...round, epoch: epoch() };
    const next = tuningReview(at, { ...source(nextKey), epoch });
    await assert.rejects(next.read(round), /source changed/i);
    const fresh = await next.read(nextKey);
    assert.equal(fresh.state, 'available');
    assert.equal(readReviewFile(dir).revision, file.revision);
    assert.equal((await next.write(sign)).result, 'conflict');
    await next.write({ ...op(0, 'move', { kind: 'land', values: moved }), round: nextKey });
    const now = readReviewFile(dir);
    assert.deepEqual(now.decisions.find(d => d.id === signed.view.decisionId), file.decisions[1]);
    assert.deepEqual(now.signoffs, file.signoffs);
    assert.deepEqual(reviewTuningHandoff(now).map(r => r.stale), [false, true]);
  }));

test('an invalid first write leaves no records and an open epoch is retired only by a valid successor', () =>
  withStudioTemp('review-tune-stale', async dir => {
    const at = location(dir), first = tuningReview(at, source());
    const bad = { ...values, 'turn.ease': { x1: 1, x2: 0, y1: 0, y2: 1 } };
    await assert.rejects(first.write(op(0, 'curve', { kind: 'land', values: bad })), /Invalid tuning value/);
    assert.deepEqual(readReviewFile(dir).decisions, []);
    const old = await first.write(op(0, 'land', { kind: 'land', values: moved }));
    const nextKey = { ...round, epoch: 'edited' }, next = tuningReview(at, source(nextKey));
    assert.equal((await next.read(nextKey)).state, 'available');
    const legacy = { on: 'render' as const, path: 'out/cut.mp4', hash: 'old-bytes', at: '2026-01-01' };
    applyReviewOps(at, [{ op: 'signoff', signoff: legacy }], 'reviewer');
    const sign = { ...op(0, 'decide', { kind: 'sign', values: moved, seen }), round: nextKey };
    await assert.rejects(next.write({ ...sign, change: { kind: 'keep', take: { key: 'original', label: 'Mine', values } } }), /in use/);
    assert.equal(readReviewFile(dir).decisions[0].state, 'open');
    await next.write(sign);
    const file = readReviewFile(dir);
    assert.equal(file.decisions[0].id, old.view.decisionId);
    assert.equal(file.decisions[0].state, 'withdrawn');
    assert.deepEqual(file.decisions[0].tuning?.current.values, moved);
    assert.deepEqual(file.signoffs, [legacy]);
    assert.deepEqual(reviewTuningHandoff(file, 'source-after-sign').map(r => r.stale), [true, true]);
  }));

test('a posted bake freezes the landing, compares stable IDs and survives retries without landing the new defaults', () =>
  withStudioTemp('review-round-declaration', async dir => {
    const { postTuningRound, readRoundDeclaration } = await import('./review-round-declaration.ts');
    const at = location(dir), review = tuningReview(at, source());
    await review.write(op(0, 'land', { kind: 'land', values: moved }));
    const signed = await review.write(op(1, 'sign', { kind: 'sign', values: moved, seen }));
    const nextKey = { ...round, epoch: 'baked' };
    const next = { ...source(nextKey), tuning: { ...musicReelTuning, knobs: musicReelTuning.knobs.map(k =>
      Object.assign({}, k, k.id === 'turn.panelSize' && { unit: '%', label: 'Panel' }, k.id === 'turn.reveal' && { initial: moved['turn.reveal'] })) } };
    writeFileSync(join(dir, 'plate.png'), Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+y9ZkAAAAASUVORK5CYII=', 'base64'));
    const plate = { frame: 90, png: 'plate.png' };
    const path = join(dir, 'round.json');
    writeFileSync(path, JSON.stringify({ from: signed.view.decisionId, revision: 2, epoch: nextKey.epoch,
      changes: [{ id: 'turn.reveal', kind: 'baked', cue: 'Entrance', previous: plate, source: plate }] }));
    const input = readRoundDeclaration(path);
    assert.throws(() => postTuningRound(at, next, { ...input, revision: 1 }), /revision changed/);
    assert.throws(() => postTuningRound(at, next, { ...input, changes: [{ id: 'turn.panelSize', kind: 'retained' }] }), /is changed/);
    postTuningRound(at, next, input);
    const file = readReviewFile(dir);
    postTuningRound(at, next, input);
    assert.equal(readReviewFile(dir).revision, file.revision);
    const receipt = file.decisions.at(-1)?.tuning;
    assert.equal(receipt?.arrival?.changes.find(c => c.id === 'turn.panelSize')?.kind, 'changed');
    assert.deepEqual(landingChanges(file, receipt?.arrival).map(c => c.id), ['turn.reveal']);
    const baked = receipt?.arrival?.changes[0];
    assert.ok(baked?.kind === 'baked');
    assert.equal(baked.value, moved['turn.reveal']);
    assert.ok(existsSync(join(dir, baked.proof.previous.image)));
    assert.ok(receipt);
    assert.equal(receipt.current.revision, 0);
    assert.equal(receipt.current.values['turn.reveal'], moved['turn.reveal']);
    assert.equal(file.decisions[0].state, 'decided');
    assert.match(cli(dir), /When it enters -2f baked/);
  }));

test('a source edit carries the landed draft and each kept take through preview, first write and the next epoch', () =>
  withStudioTemp('review-carry', async dir => {
    const at = location(dir), review = tuningReview(at, source());
    await review.write(op(0, 'land', { kind: 'land', values: moved }));
    const take = { key: 'gentle', label: 'Gentle', values: { ...values, 'turn.panelSize': 0.75 } };
    await review.write(op(1, 'keep', { kind: 'keep', take }));
    const prior = readReviewFile(dir);
    const nextKey = { ...round, epoch: 'new-code' };
    const next = tuningReview(at, source(nextKey));
    const candidate = await next.read(nextKey);
    assert.deepEqual(candidate.current.values, moved);
    assert.deepEqual(candidate.original.values, values);
    assert.deepEqual(candidate.takes.at(-1), take);
    assert.deepEqual(readReviewFile(dir), prior);
    const stored = await next.write({ round: nextKey, expectedRevision: 0, operationId: 'save-second', change: {
      kind: 'keep', take: { key: 'second', label: 'Second', values },
    } });
    assert.deepEqual(stored.view.current.values, moved);
    const record = readReviewFile(dir).decisions.at(-1)?.tuning;
    assert.deepEqual(record?.kept.map(t => t.key), ['gentle', 'second']);
    assert.deepEqual(record?.differences.map(d => d.id), ['turn.reveal']);
    const changedKey = { ...round, epoch: 'unit-change' };
    const nextSource = source(changedKey);
    const knobs = nextSource.tuning.knobs.map(k => k.id === 'turn.panelSize' ? { ...k, unit: 'px' } : k);
    const changed = await tuningReview(at, { ...nextSource, tuning: { ...nextSource.tuning, knobs } }).read(changedKey);
    assert.deepEqual(changed.current.values, moved);
    assert.deepEqual(changed.takes.at(-2)?.values, values);
    assert.deepEqual(changed.carryIssues?.map(i => [i.take, i.reason]), [
      ['Current', 'unit changed'], ['Gentle', 'unit changed'], ['Second', 'unit changed'],
    ]);
  }));

test('a kept take keeps its name if new source claims its key, and a narrower domain reports exactly what fell back', () =>
  withStudioTemp('review-carry-domain', async dir => {
    const at = location(dir), review = tuningReview(at, source());
    const custom = { ...moved, 'turn.panelSize': 1.5 };
    await review.write(op(0, 'keep-first', { kind: 'keep', take: { key: 'short', label: 'My short take', values: custom } }));
    const key = { ...round, epoch: 'narrower' };
    const sourceNext = source(key);
    const tuning = { ...sourceNext.tuning,
      knobs: sourceNext.tuning.knobs.map(knob => knob.id !== 'turn.panelSize' ? knob : {
        ...knob, editor: { ...knob.editor, max: 1, validate: (v: unknown): v is number => typeof v === 'number' && knob.editor.validate(v) && v <= 1 },
      }),
      presets: [{ key: 'short', label: 'New preset', values }],
    };
    const next = tuningReview(at, { ...sourceNext, tuning });
    const fresh = await next.read(key);
    assert.deepEqual(fresh.current.values, values);
    assert.deepEqual(fresh.takes.map(t => t.key), ['short', 'short-kept']);
    assert.equal(fresh.takes[1].label, 'My short take');
    assert.deepEqual(fresh.takes[1].values, moved);
    assert.deepEqual(fresh.carryIssues?.map(issue => [issue.takeKey, issue.id, issue.value]), [['short', 'turn.panelSize', 1.5]]);
  }));

const scaleCurve = (scale: number) => ({ scale, points: [{ x: 0, y: 0 }, { x: 1, y: 1 }] });

test('changing a scalar to a drawn response converts the landed draft and each kept take independently', () =>
  withStudioTemp('review-response-carry', async dir => {
    const at = location(dir), review = tuningReview(at, source()), id = 'turn.panelSize';
    await review.write(op(0, 'move', { kind: 'land', values: { ...values, [id]: .85 } }));
    await review.write(op(1, 'keep', { kind: 'keep', take: { key: 'heavy', label: 'Heavy', values: { ...values, [id]: 1.25 } } }));
    const knob = responseCurveKnob(id, { label: 'Draw the scale', initial: scaleCurve(1),
      carry: (saved, unit) => typeof saved === 'number' && unit === '×' ? scaleCurve(saved) : undefined });
    const key = { ...round, epoch: 'drawn' };
    const tuning: typeof musicReelTuning = { ...musicReelTuning,
      knobs: musicReelTuning.knobs.map(old => old.id === id ? knob : old),
      resolve(subject, settings) {
        const curve = settings[id];
        assert.ok(knob.editor.validate(curve));
        return musicReelTuning.resolve(subject, { ...settings, [id]: curve.scale });
      },
    };
    const fresh = await tuningReview(at, { ...source(key), tuning }).read(key);
    assert.deepEqual(fresh.current.values[id], scaleCurve(.85));
    assert.deepEqual(fresh.takes.at(-1)?.values[id], scaleCurve(1.25));
    assert.deepEqual(fresh.carryIssues, []);
  }));
