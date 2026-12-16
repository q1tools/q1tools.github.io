"use strict";

// Run with node tests/outline.test.js. Optional MDL paths add real round trips.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

// Load the production parser and writer without starting the WebGL UI.
const source = fs.readFileSync(path.join(__dirname, "../app.js"), "utf8");
const context = {
  Uint8Array,
  document: {
    getElementById: () => ({ getContext: () => ({}) }),
    querySelector: () => null,
    querySelectorAll: () => [],
  },
};
vm.runInNewContext(source.replace("  init();", `  globalThis.api = {
    parseMDL, serializeMDL, computeAliasLightnormalIndices, findClosestAliasNormalIndex,
    conflictingGroups, repairOutlineNormals, floorClearance, findPackedOverlaps,
    buildRenderData, uvPaddingRisks, outlineStep, expandAliasNormals,
  };`), context);
const api = context.api;
const up = api.findClosestAliasNormalIndex(0, 0, 1);
const right = api.findClosestAliasNormalIndex(1, 0, 0);
const down = api.findClosestAliasNormalIndex(0, 0, -1);

function fixture() {
  const positions = new Float32Array([0,0,0, 0,2,0, 2,0,0, 0,0,0, 0,0,2, 0,2,0]);
  const triangles = [[0,1,2], [3,4,5]].map(vertIndex => ({ facesfront: 1, vertIndex }));
  const stVerts = [[1,1],[1,3],[3,1],[5,1],[5,3],[7,1]].map(([s,t]) => ({ s,t,onseam:0 }));
  return {
    numVerts: 6, numTris: 2, triangles, stVerts, scale: [1,1,1], scaleOrigin: [0,0,0],
    numSkins: 1, skins: [{ type: "single", frames: [new Uint8Array(64)] }],
    skinWidth: 8, skinHeight: 8, eyePosition: [0,0,0], boundingRadius: 4,
    topFrames: [{ type: "single", poseIndices: [0], name: "test" }],
    poses: [{ name: "test", positions, lightnormalIndices: new Uint8Array([up,up,up,right,right,right]) }],
  };
}

function roundTrip(bytes, name) {
  const model = api.parseMDL(bytes, name);
  const output = api.parseMDL(api.serializeMDL(model), name);
  assert.equal(output.poses.length, model.poses.length);
  for (const [i, pose] of model.poses.entries()) {
    assert.deepEqual(output.poses[i].lightnormalIndices, pose.lightnormalIndices, name + " pose " + i);
    assert.deepEqual(output.poses[i].positions, pose.positions);
  }
  assert.deepEqual(output.stVerts, model.stVerts);
  assert.deepEqual(output.triangles, model.triangles);
  assert.deepEqual(output.skins, model.skins);
  console.log("Preserved", name, model.numVerts, "vertices,", model.poses.length, "poses");
}

const model = fixture();
const pose = model.poses[0];
const calculated = api.computeAliasLightnormalIndices(pose.positions, model.triangles, 6);
assert.deepEqual([...calculated], [up,up,up,right,right,right]);
const groups = api.conflictingGroups(model);
assert.equal(groups.length, 2);
const protectedNormals = api.repairOutlineNormals(model, groups, true)[0];
assert.deepEqual([...protectedNormals], [...pose.lightnormalIndices]);
const repaired = api.repairOutlineNormals(model, groups, false)[0];
assert.equal(repaired[0], repaired[3]);
assert.equal(repaired[1], repaired[5]);
assert.equal(repaired[2], up);
assert.equal(repaired[4], right);
assert.equal(pose.lightnormalIndices[3], right);
pose.lightnormalIndices = repaired;
assert.equal(api.conflictingGroups(model).length, 0);
roundTrip(api.serializeMDL(model), "repaired seam");

const moving = fixture();
const nextPose = structuredClone(moving.poses[0]);
nextPose.positions[9] = 1;
moving.poses.push(nextPose);
assert.equal(api.conflictingGroups(moving).length, 1);
moving.topFrames = [{ type: "group", poseIndices: [0,1], intervals: [0.1,0.2] }];
roundTrip(api.serializeMDL(moving), "group");
const sheets = fixture();
sheets.poses[0].lightnormalIndices[3] = down;
assert.equal(api.repairOutlineNormals(sheets, api.conflictingGroups(sheets), false)[0][3], down);
assert.equal(api.floorClearance(sheets, 0), 0);
assert.ok(api.floorClearance(sheets, 5) < 0);
assert.equal(api.outlineStep(sheets, 5)[2], 5 * 50 / 6);

const check = fixture();
check.render = api.buildRenderData(check);
assert.ok(api.uvPaddingRisks(check).has(5));
assert.equal(api.findPackedOverlaps(check).pair, undefined);
check.poses[0].positions.set([2,0,0, 0,2,0, 2,2,0], 9);
assert.equal(api.findPackedOverlaps(check).pair, undefined, "shared edge");
check.poses[0].positions.set([1,0,0, 0,2,0, 2,2,0], 9);
assert.ok(api.findPackedOverlaps(check).pair, "partial overlap");
check.poses[0].positions.set([2,0,0, 0,2,0, 0,0,0], 9);
assert.ok(api.findPackedOverlaps(check).pair, "reversed duplicate");
for (const file of process.argv.slice(2)) roundTrip(new Uint8Array(fs.readFileSync(file)), file);
console.log("Outline tests passed");
