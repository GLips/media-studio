import assert from 'node:assert/strict';
import { test } from 'node:test';
import { repeatControl, bindRepeat } from './move-repeat.ts';
import { bindCueControl, cueControl } from './move-cue.ts';
import { numberDomain, choiceDomain } from './property-domain.ts';
import { setPropertyKey, samplePropertyKeys, type PropertyKeys } from './property-keys.ts';
import { bindMoveProperty, moveProperty } from './move-property.ts';
import type { TuningJson } from './tuning.ts';
import { retimePropertyKey, retimeTrackEvent } from './property-retime.ts';
import { propertyPictureInputs, validatePropertyGraph } from './tuning-object.ts';
import { initialTuningValues } from './tuning-values.ts';

const domain = numberDomain({min:0,max:100});
const span = {from:20,end:100};
const leaf = moveProperty('arm', {label:'Brush arm',domain});

test('director keys mix with the moving base, have exact endpoints and local, separately held runs', () => {
  const one = setPropertyKey(leaf.initial,10,40);
  const value = (layer: PropertyKeys<number>, at: number) => samplePropertyKeys(layer,at,at,domain);
  assert.equal(value(one,7),7);
  assert.equal(value(one,10),40);
  assert.equal(value(one,13),13);
  assert.ok(value(one,12)>12 && value(one,12)<40);
  const pair = setPropertyKey(one,20,80);
  assert.equal(value(pair,15),60);
  const later = setPropertyKey(pair,40,30,null);
  assert.equal(value(later,28),28);
  assert.equal(value(later,40),30);
  const held = {...later,runs:later.runs.map(r => ({id:r.id,keys:r.keys,before:r.before,after:r.after,hold:true}))};
  assert.equal(value(held,28),80);
  assert.equal(value(held,59),30);
  assert.equal(leaf.editor.validate(setPropertyKey(pair,12,110)),false);
  const choice = choiceDomain(['off','on']);
  const switches = setPropertyKey(setPropertyKey({version:1,runs:[]},5,'on' as const),9,'off' as const);
  assert.equal(samplePropertyKeys(switches,3,'off',choice),'off');
  assert.equal(samplePropertyKeys(switches,8,'off',choice),'on');
});

// The leaf under test is a number property, so its samples are numbers.
const sampledNumber = (value: TuningJson) => Number(value);

test('a mark on a moving limb approaches its exact position without reversing and meets the release pose', () => {
  const compare = (value: number) => {
    const layer = setPropertyKey(leaf.initial, 4, value);
    const track = bindMoveProperty(leaf, { arm: layer }, { ...span, base: frame => frame * 10 });
    return Array.from({ length: 7 }, (_, i) => sampledNumber(track.sample(span.from + i + 1)));
  };
  const positions = compare(15);
  assert.deepEqual(positions, positions.toSorted((a, b) => a - b));
  assert.deepEqual([positions[0], positions[3], positions[6]], [10, 15, 70]);
  assert.deepEqual(compare(40), [10, 20, 30, 40, 50, 60, 70]);
});

test('a key beside the cut blends toward the last available drawing', () => {
  const layer = setPropertyKey(leaf.initial, 3, 10);
  const track = bindMoveProperty(leaf, {arm: layer}, {from: 20, end: 25, base: local => {
    assert.ok(local >= 0 && local < 5);
    return local;
  }});
  assert.equal(track.sample(23), 10);
  assert.ok(sampledNumber(track.sample(24)) < 10);
});

test('the projector, held-drawing clock and retimed diamond write the same property', () => {
  const clock = {toLocal:(f:number) => Math.floor((f-20)/3), toFrame:(f:number) => 20+f*3};
  const bound = (layer: PropertyKeys<number>) => bindMoveProperty(leaf,{arm:layer},{
    ...span, clock, base:() => 0, project:(_f,n) => ({x:n/100,y:0}),
  });
  const empty = bound(leaf.initial), values = empty.move(31,{x:.8,y:0});
  const layer = values.arm;
  assert.ok(leaf.editor.validate(layer));
  const edited = bound(layer);
  assert.equal(edited.sample(29),80);
  assert.equal(edited.grip(31)?.at.x,.8);
  const move = retimePropertyKey(edited,layer.runs[0].id,0,35,40);
  assert.equal(move.frame,35);
  assert.ok(leaf.editor.validate(move.value));
  assert.equal(bound(move.value).sample(36),40);
});

test('a repeated move recipe declares the affected picture properties', () => {
  const initial = {at:3,count:2,period:4,size:5};
  const wave = repeatControl('wave',{label:'Wave',initial,writes:['arm'],tailFrames:1});
  const instances = [leaf,wave], values = initialTuningValues(instances);
  const bindings = {propertyTracks:[bindMoveProperty(leaf,values,{...span,base:() => 0})],
    actionStrips:[bindRepeat(wave,values,span)]};
  validatePropertyGraph(instances,bindings);
  assert.throws(() => validatePropertyGraph(instances,{...bindings,actionStrips:[{...bindings.actionStrips[0],writes:['head']}]}),/mask/);
});

test('declared time constraints clamp the displayed event, and independent events can cross', () => {
  const beats = cueControl('attacks',{label:'House switches',locked:['origin']});
  const source = [{id:'origin',frame:0},{id:'tip',frame:12},{id:'crest',frame:17}];
  const value = beats.move(beats.initial,'crest',4);
  const track = bindCueControl(beats,{attacks:value},{...span,events:source,bounds:id =>
    id === 'crest' ? {min:7,max:70} : {min:0,max:79}});
  assert.equal(track.events.find(e => e.id === 'crest')?.frame,7);
  assert.equal(retimeTrackEvent(track,'tip',24).frame,24);
  assert.equal(retimeTrackEvent(track,'crest',21).frame,27);
  assert.throws(() => retimeTrackEvent(track,'origin',24),/event/);
  const collision = bindCueControl(beats,{attacks:beats.move(beats.initial,'tip',17)}, {...span,events:source});
  assert.deepEqual(collision.parked,[{id:'tip',frame:17}]);
  assert.equal(collision.events.at(-1)?.id,'crest');
  assert.ok(!beats.editor.validate({version:1,moves:{origin:3}}));
});

test('a picture fingerprint keeps other appearances and out-of-reach exposures reusable', () => {
  const fingerprint = (layer: PropertyKeys<number>, coat: string) => {
    const values = {arm:layer,coat};
    const bound = bindMoveProperty(leaf,values,{...span,base:() => 0});
    return propertyPictureInputs(values,{propertyTracks:[bound]},[{id:'coat',intervals:[{from:100,end:120}]}]);
  };
  const base = fingerprint(leaf.initial,'red'), edit = fingerprint(setPropertyKey(leaf.initial,10,40),'blue');
  assert.equal(base(26),edit(26)); assert.notEqual(base(30),edit(30));
  assert.equal(base(36),edit(36)); assert.notEqual(base(105),edit(105));
});

test('linked property cycles report their path', () => {
  const a = moveProperty('arm',{label:'Arm',domain,drivers:['motor']});
  const b = moveProperty('motor',{label:'Motor',domain,drivers:['arm']});
  const props = [a,b], values = initialTuningValues(props);
  const propertyTracks = props.map(p => bindMoveProperty(p,values,{...span,base:() => 0}));
  assert.throws(() => validatePropertyGraph(props,{propertyTracks}),/arm → motor → arm/);
});
