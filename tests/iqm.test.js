'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { build, POST, FLAG } = require('./iqm-sample.js');

const scripts = path.join(__dirname, '../qwt/QuakeWebTools/scripts');
const context = vm.createContext({ TextDecoder });
for (const file of ['util/fileutil.js', 'types/md5.js', 'types/iqm.js']) {
  vm.runInContext(fs.readFileSync(path.join(scripts, file), 'utf8'), context);
}
const { IQM } = context.QuakeWebTools;

const open = bytes => new IQM('progs/test.iqm', new Uint8Array(bytes).buffer);

function assertVertices(surface, expected) {
  expected.flat().forEach((value, i) => {
    assert.ok(Math.abs(surface.vertices[i] - value) < 0.001, `${i}: ${surface.vertices[i]} should be ${value}`);
  });
}

test('reads meshes, bones and animations', () => {
  const model = open(build());
  assert.deepEqual(Array.from(model.surfaces, s => s.shader), ['post_mat', 'flag_mat']);
  assert.deepEqual(Array.from(model.surfaces, s => Array.from(s.indices)), [[0, 1, 2], [0, 1, 2]]);
  assert.deepEqual(Array.from(model.joints, j => j.name), ['root', 'tip']);
  assert.deepEqual(Array.from(model.animations, a => a.filename), ['wave', 'grow']);
  assertVertices(model.surfaces[0], POST);
  assertVertices(model.surfaces[1], FLAG);
});

test('animations move vertices with their bones', () => {
  const model = open(build());
  const [wave, grow] = model.animations;

  model.pose(wave.getJoints(0));
  assertVertices(model.surfaces[1], FLAG);

  model.pose(wave.getJoints(0.1)); // second frame, at 10 a second
  assertVertices(model.surfaces[0], POST);
  assertVertices(model.surfaces[1], [[10, 0, 0], [10, 4, 0], [10, 0, 6]]);

  model.pose(wave.getJoints(0.05)); // halfway is an eighth of a turn
  const half = 4 * Math.SQRT1_2;
  assertVertices(model.surfaces[1], [[10, 0, 0], [10 + half, half, 0], [10, 0, 6]]);

  model.pose(grow.getJoints(0.05)); // no speed stored, so 20 a second; the tip follows the root
  assertVertices(model.surfaces[0], POST.map(v => v.map(n => n * 2)));
  assertVertices(model.surfaces[1], FLAG.map(v => v.map(n => n * 2)));

  model.pose(null);
  assertVertices(model.surfaces[1], FLAG);
});

test('normals turn with their bones', () => {
  const model = open(build());
  const before = Array.from(model.surfaces[1].normals.slice(0, 3), Math.round);
  model.pose(model.animations[0].getJoints(0.1));
  const after = Array.from(model.surfaces[1].normals.slice(0, 3), Math.round);
  assert.deepEqual(after.map(n => n + 0), [-before[1] + 0, before[0] + 0, 0]);
  assert.equal(Math.abs(before[1]), 1);
});

test('vertices without weights follow the first bone', () => {
  const model = open(build({ weights: false }));
  model.pose(model.animations[1].getJoints(0.05));
  assertVertices(model.surfaces[1], FLAG.map(v => v.map(n => n * 2)));
});

test("uses the skins FTE's tools store", () => {
  assert.deepEqual(Array.from(open(build({ skins: true })).surfaces, s => s.shader), ['post_mat', 'progs/red.tga']);
});

test('reads a model without bones', () => {
  const model = open(fs.readFileSync(path.join(__dirname, 'invulner.iqm')));
  assert.equal(model.surfaces.length, 1);
  assert.equal(model.surfaces[0].indices.length, 452 * 3);
  assert.equal(model.surfaces[0].shader, 'invulner');
  assert.equal(model.animations.length, 0);
});

test('explains files it cannot read', () => {
  assert.throws(() => open(Buffer.alloc(0)), /test\.iqm': not an IQM file/);
  assert.throws(() => open(Buffer.alloc(500, 7)), /not an IQM file/);
  assert.throws(() => open(build({ version: 1 })), /version 1, and only version 2/);
  const onlyAnimations = build();
  onlyAnimations.writeUInt32LE(0, 16 + 5 * 4);
  assert.throws(() => open(onlyAnimations), /no mesh, only animations/);
});

test('never crashes or hangs on a cut or corrupted file', () => {
  const good = build({ skins: true });
  for (let length = 0; length < good.length; length += 4) {
    try { open(good.subarray(0, length)); } catch (error) { assert.match(error.message, /^Invalid IQM file/); }
  }
  for (let offset = 16; offset < good.length; offset += 4) {
    for (const value of [0, 1, 0x7fffffff, 0xffffffff]) {
      const bad = Buffer.from(good);
      bad.writeUInt32LE(value, offset);
      let model;
      try { model = open(bad); } catch (error) { assert.match(error.message, /^Invalid IQM file/, `offset ${offset}`); continue; }
      model.animations.forEach(animation => model.pose(animation.getJoints(0.05)));
    }
  }
});
