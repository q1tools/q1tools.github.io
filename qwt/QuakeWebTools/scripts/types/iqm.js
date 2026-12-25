var QuakeWebTools = QuakeWebTools || {};

/**
* Inter-Quake Model (.iqm): surfaces with an optional skeleton and animations, all in one file.
* Has the same viewer interface as QuakeWebTools.MD5Mesh, which must be loaded first.
* Format: https://github.com/lsalzman/iqm/blob/master/iqm.txt
* @constructor
* @param {String} path File path/name.
* @param {ArrayBuffer} arraybuffer Raw file data.
*/
QuakeWebTools.IQM = function(path, arraybuffer) {
  this.filename = QuakeWebTools.FileUtil.getFilename(path);
  this.viewScale = 0.096; // the same as MD5
  this.viewDistance = 2.2;
  this.boundingRadius = 1;
  this.joints = [];
  this.surfaces = [];
  this.animations = []; // each has a filename (its name) and getJoints(seconds), like an MD5Anim
  this._data = new DataView(arraybuffer);
  this._group = null;

  this._parseHeader();
  this._parseSurfaces();
  this._parseJoints();
  this._parseAnimations();
  this._data = null;

  this.boundingRadius = this._getBounds().radius || this.boundingRadius;
};

QuakeWebTools.IQM.HEADER = [
  "version", "filesize", "flags", "num_text", "ofs_text", "num_meshes", "ofs_meshes",
  "num_vertexarrays", "num_vertexes", "ofs_vertexarrays", "num_triangles", "ofs_triangles", "ofs_adjacency",
  "num_joints", "ofs_joints", "num_poses", "ofs_poses", "num_anims", "ofs_anims",
  "num_frames", "num_framechannels", "ofs_frames", "ofs_bounds", "num_comment", "ofs_comment",
  "num_extensions", "ofs_extensions"
];

/** Vertex number formats: size in bytes and DataView method. Half floats (6) aren't supported. */
QuakeWebTools.IQM.FORMATS = {
  0: [1, "getInt8"], 1: [1, "getUint8"], 2: [2, "getInt16"], 3: [2, "getUint16"],
  4: [4, "getInt32"], 5: [4, "getUint32"], 7: [4, "getFloat32"], 8: [8, "getFloat64"]
};

QuakeWebTools.IQM.prototype._fail = function(reason) {
  throw new Error("Invalid IQM file '" + this.filename + "': " + reason + ".");
};

/** Check that a table lies inside the file, before anything is read or allocated for it. */
QuakeWebTools.IQM.prototype._check = function(offset, count, size, name) {
  if (offset + count * size > this._data.byteLength) this._fail("its " + name + " are incomplete");
};

QuakeWebTools.IQM.prototype._floats = function(offset, count) {
  var values = [];
  for (var i = 0; i < count; ++i) values.push(this._data.getFloat32(offset + i * 4, true));
  return values;
};

QuakeWebTools.IQM.prototype._uints = function(offset, count) {
  var values = [];
  for (var i = 0; i < count; ++i) values.push(this._data.getUint32(offset + i * 4, true));
  return values;
};

QuakeWebTools.IQM.prototype._text = function(index) {
  var bytes = [];
  for (var i = index; i < this.header.num_text; ++i) {
    var code = this._data.getUint8(this.header.ofs_text + i);
    if (!code) break;
    bytes.push(code);
  }
  return new TextDecoder("utf-8").decode(new Uint8Array(bytes));
};

QuakeWebTools.IQM.prototype._parseHeader = function() {
  var data = this._data;
  var magic = "INTERQUAKEMODEL\0";
  if (data.byteLength < 124) this._fail("not an IQM file");
  for (var i = 0; i < magic.length; ++i) {
    if (data.getUint8(i) !== magic.charCodeAt(i)) this._fail("not an IQM file");
  }

  var header = this.header = {};
  QuakeWebTools.IQM.HEADER.forEach(function(name, index) {
    header[name] = data.getUint32(16 + index * 4, true);
  });
  if (header.version !== 2) this._fail("it is version " + header.version + ", and only version 2 is supported");
  this._check(header.ofs_text, header.num_text, 1, "names");
};

/**
* Read the vertex arrays that matter for display.
* @return {Object} Typed arrays by name; ones the file doesn't have are missing.
*/
QuakeWebTools.IQM.prototype._parseVertexArrays = function() {
  var header = this.header;
  var kinds = {
    0: ["position", 3, Float32Array], 1: ["uv", 2, Float32Array], 2: ["normal", 3, Float32Array],
    4: ["joint", 4, Uint32Array], 5: ["weight", 4, Float32Array]
  };
  var arrays = {};

  this._check(header.ofs_vertexarrays, header.num_vertexarrays, 20, "vertex arrays");
  for (var i = 0; i < header.num_vertexarrays; ++i) {
    // type, flags, format, size, offset
    var entry = this._uints(header.ofs_vertexarrays + i * 20, 5);
    var kind = kinds[entry[0]];
    var format = QuakeWebTools.IQM.FORMATS[entry[2]];
    if (!kind || !format || entry[3] !== kind[1]) continue;

    var total = header.num_vertexes * kind[1];
    this._check(entry[4], total, format[0], "vertices");
    var values = new kind[2](total);
    for (var v = 0; v < total; ++v) values[v] = this._data[format[1]](entry[4] + v * format[0], true);
    arrays[kind[0]] = values;
  }
  if (!arrays.position) this._fail("it has no vertex positions");
  return arrays;
};

QuakeWebTools.IQM.prototype._parseSurfaces = function() {
  var header = this.header;
  if (!header.num_meshes || !header.num_vertexes) this._fail("it contains no mesh, only animations");
  this._check(header.ofs_meshes, header.num_meshes, 24, "meshes");
  this._check(header.ofs_triangles, header.num_triangles, 12, "triangles");
  var arrays = this._parseVertexArrays();
  var skins = this._parseSkins();

  for (var i = 0; i < header.num_meshes; ++i) {
    // name, material, first vertex, vertices, first triangle, triangles
    var mesh = this._uints(header.ofs_meshes + i * 24, 6);
    var first = mesh[2];
    var count = mesh[3];
    if (first + count > header.num_vertexes || mesh[4] + mesh[5] > header.num_triangles) {
      this._fail("mesh " + i + " refers to data that isn't there");
    }

    var indices = new Uint32Array(this._uints(header.ofs_triangles + mesh[4] * 12, mesh[5] * 3));
    for (var t = 0; t < indices.length; ++t) {
      indices[t] -= first; // wraps round to a huge number if it was below first
      if (indices[t] >= count) this._fail("mesh " + i + " refers to data that isn't there");
    }

    var base = arrays.position.slice(first * 3, (first + count) * 3);
    var baseNormals = arrays.normal
      ? arrays.normal.slice(first * 3, (first + count) * 3)
      : QuakeWebTools.MD5.smoothNormals(base, indices);
    this.surfaces.push({
      name: this._text(mesh[0]),
      shader: skins[i] || this._text(mesh[1]),
      base: base,
      baseNormals: baseNormals,
      vertices: base.slice(),
      normals: baseNormals.slice(),
      uvs: arrays.uv ? arrays.uv.slice(first * 2, (first + count) * 2) : new Float32Array(count * 2),
      indices: indices,
      bones: arrays.joint && arrays.joint.slice(first * 4, (first + count) * 4),
      weights: arrays.weight && arrays.weight.slice(first * 4, (first + count) * 4)
    });
  }
};

/**
* FTE's tools can store skins in an extension, which Quake engines use instead of the material.
* @return {Array} First skin of each mesh, or an empty list.
*/
QuakeWebTools.IQM.prototype._parseSkins = function() {
  var header = this.header;
  var offset = header.ofs_extensions;
  var skins = [];

  this._check(0, header.num_extensions, 16, "extensions");
  for (var i = 0; i < header.num_extensions; ++i) {
    this._check(offset, 1, 16, "extensions");
    // name, size, offset, next extension
    var extension = this._uints(offset, 4);
    offset = extension[3];
    if (this._text(extension[0]).toUpperCase() !== "FTE_SKINS") continue;

    // skin frame count, unused, skins per mesh, then the frames, then each mesh's skins
    var start = extension[2];
    this._check(start, 2 + header.num_meshes, 4, "skins");
    var numFrames = this._data.getUint32(start, true);
    var counts = this._uints(start + 8, header.num_meshes);
    var frames = start + 8 + header.num_meshes * 4;
    var skin = frames + numFrames * 8;
    for (var m = 0; m < counts.length; ++m) {
      if (counts[m]) {
        this._check(skin, counts[m], 12, "skins");
        var firstFrame = this._data.getUint32(skin, true);
        if (firstFrame < numFrames) skins[m] = this._text(this._data.getUint32(frames + firstFrame * 8, true));
      }
      skin += counts[m] * 12;
    }
    break;
  }
  return skins;
};

QuakeWebTools.IQM.prototype._parseJoints = function() {
  var IQM = QuakeWebTools.IQM;
  var header = this.header;
  this._check(header.ofs_joints, header.num_joints, 48, "bones");

  for (var i = 0; i < header.num_joints; ++i) {
    var offset = header.ofs_joints + i * 48;
    var parent = this._data.getInt32(offset + 4, true);
    if (parent >= i) this._fail("bone " + i + " is not valid");
    var matrix = IQM.toMatrix(this._floats(offset + 8, 10));
    if (parent >= 0) matrix = IQM.multiply(this.joints[parent].matrix, matrix);
    this.joints.push({
      name: this._text(this._data.getUint32(offset, true)),
      parent: parent,
      matrix: matrix,
      inverse: IQM.invert(matrix)
    });
  }

  // like Quake engines, attach vertices without weights to the first bone
  this.surfaces.forEach(function(surface) {
    var count = surface.base.length / 3;
    var bones = surface.bones || new Uint32Array(count * 4);
    var weights = surface.weights || new Float32Array(count * 4);
    for (var v = 0; v < count * 4; v += 4) {
      var total = weights[v] + weights[v + 1] + weights[v + 2] + weights[v + 3];
      if (!(total > 0)) {
        weights.set([1, 0, 0, 0], v);
        total = 1;
      }
      for (var w = v; w < v + 4; ++w) {
        weights[w] /= total; // stored as either 0 to 255 or 0 to 1
        if (this.joints.length && weights[w] && bones[w] >= this.joints.length) {
          this._fail("a vertex is attached to a bone that isn't there");
        }
      }
    }
    surface.bones = bones;
    surface.weights = weights;
  }, this);
};

QuakeWebTools.IQM.prototype._parseAnimations = function() {
  var header = this.header;
  if (!header.num_anims || !header.num_poses || header.num_poses !== header.num_joints) return;
  this._check(header.ofs_poses, header.num_poses, 88, "animations");
  this._check(header.ofs_anims, header.num_anims, 20, "animations");

  // each bone has 10 values: position, rotation and scale. Only ones that change are stored.
  var poses = [];
  var used = 0;
  for (var p = 0; p < header.num_poses; ++p) {
    var offset = header.ofs_poses + p * 88;
    var mask = this._data.getUint32(offset + 4, true);
    poses.push({ mask: mask, base: this._floats(offset + 8, 10), scale: this._floats(offset + 48, 10) });
    for (var bit = 0; bit < 10; ++bit) used += (mask >> bit) & 1;
  }
  this._check(header.ofs_frames, header.num_frames * used, 2, "animation frames");

  var next = header.ofs_frames;
  var frames = [];
  for (var f = 0; f < header.num_frames; ++f) {
    frames.push(poses.map(function(pose) {
      return pose.base.map(function(value, channel) {
        if (!(pose.mask & (1 << channel))) return value;
        value += this._data.getUint16(next, true) * pose.scale[channel];
        next += 2;
        return value;
      }, this);
    }, this));
  }

  for (var a = 0; a < header.num_anims; ++a) {
    // name, first frame, frames, frame rate, flags
    var entry = this._uints(header.ofs_anims + a * 20, 3);
    if (!entry[2]) continue;
    if (entry[1] + entry[2] > frames.length) this._fail("animation " + a + " refers to frames that aren't there");
    this.animations.push({
      filename: this._text(entry[0]) || "Animation " + (a + 1),
      frameRate: this._floats(header.ofs_anims + a * 20 + 12, 1)[0] || 20, // what Quake engines assume
      frames: frames.slice(entry[1], entry[1] + entry[2]),
      getJoints: this._getJoints.bind(this, this.animations.length)
    });
  }
};

/**
* Get the skeleton at a point in time, blending between frames and looping.
* @param {Number} index Which animation.
* @param {Number} seconds Time since the animation started.
* @return {Array} Each bone's movement from the default pose, for pose().
*/
QuakeWebTools.IQM.prototype._getJoints = function(index, seconds) {
  var IQM = QuakeWebTools.IQM;
  var animation = this.animations[index];
  var position = (seconds * animation.frameRate) % animation.frames.length;
  var first = Math.floor(position);
  var blend = position - first;
  var frame1 = animation.frames[first];
  var frame2 = animation.frames[(first + 1) % animation.frames.length];
  var world = [];

  return this.joints.map(function(joint, i) {
    var a = frame1[i];
    var b = frame2[i];
    var dot = a[3] * b[3] + a[4] * b[4] + a[5] * b[5] + a[6] * b[6];
    var matrix = IQM.toMatrix(a.map(function(value, channel) {
      var isRotation = channel >= 3 && channel <= 6;
      var target = isRotation && dot < 0 ? -b[channel] : b[channel]; // take the short way round
      return value * (1 - blend) + target * blend;
    }));
    world[i] = joint.parent >= 0 ? IQM.multiply(world[joint.parent], matrix) : matrix;
    return IQM.multiply(world[i], joint.inverse);
  });
};

/**
* Matrices are 3 rows of 4: a rotation and scale, then a position.
* @param {Array} v Position (3), rotation (4) and scale (3).
*/
QuakeWebTools.IQM.toMatrix = function(v) {
  var length = Math.sqrt(v[3] * v[3] + v[4] * v[4] + v[5] * v[5] + v[6] * v[6]) || 1;
  var x = v[3] / length, y = v[4] / length, z = v[5] / length, w = v[6] / length;
  return [
    (1 - 2 * (y * y + z * z)) * v[7], 2 * (x * y - z * w) * v[8], 2 * (x * z + y * w) * v[9], v[0],
    2 * (x * y + z * w) * v[7], (1 - 2 * (x * x + z * z)) * v[8], 2 * (y * z - x * w) * v[9], v[1],
    2 * (x * z - y * w) * v[7], 2 * (y * z + x * w) * v[8], (1 - 2 * (x * x + y * y)) * v[9], v[2]
  ];
};

QuakeWebTools.IQM.multiply = function(a, b) {
  var result = [];
  for (var row = 0; row < 12; row += 4) {
    for (var column = 0; column < 4; ++column) {
      result.push(a[row] * b[column] + a[row + 1] * b[column + 4] + a[row + 2] * b[column + 8] +
        (column === 3 ? a[row + 3] : 0));
    }
  }
  return result;
};

/** For each of a matrix's rows, the cross product of the other two. This is also how normals turn. */
QuakeWebTools.IQM.cofactors = function(m) {
  return [
    m[5] * m[10] - m[6] * m[9], m[6] * m[8] - m[4] * m[10], m[4] * m[9] - m[5] * m[8],
    m[9] * m[2] - m[10] * m[1], m[10] * m[0] - m[8] * m[2], m[8] * m[1] - m[9] * m[0],
    m[1] * m[6] - m[2] * m[5], m[2] * m[4] - m[0] * m[6], m[0] * m[5] - m[1] * m[4]
  ];
};

QuakeWebTools.IQM.invert = function(m) {
  var c = QuakeWebTools.IQM.cofactors(m);
  var size = m[0] * c[0] + m[1] * c[1] + m[2] * c[2];
  var scale = size ? 1 / size : 0; // a bone scaled to nothing has no inverse
  var result = [];
  for (var row = 0; row < 3; ++row) {
    var x = c[row] * scale, y = c[row + 3] * scale, z = c[row + 6] * scale;
    result.push(x, y, z, -(x * m[3] + y * m[7] + z * m[11]));
  }
  return result;
};

/**
* Move the vertices to match a skeleton.
* @param {Array=} joints From an animation's getJoints, or null for the default pose.
*/
QuakeWebTools.IQM.prototype.pose = function(joints) {
  this.surfaces.forEach(function(surface) {
    if (!joints) {
      surface.vertices.set(surface.base);
      surface.normals.set(surface.baseNormals);
      return;
    }

    var m = new Array(12);
    for (var v = 0; v < surface.base.length; v += 3) {
      m.fill(0);
      for (var w = v / 3 * 4; w < v / 3 * 4 + 4; ++w) {
        var weight = surface.weights[w];
        if (!weight) continue;
        var joint = joints[surface.bones[w]];
        for (var i = 0; i < 12; ++i) m[i] += joint[i] * weight;
      }

      var x = surface.base[v], y = surface.base[v + 1], z = surface.base[v + 2];
      var nx = surface.baseNormals[v], ny = surface.baseNormals[v + 1], nz = surface.baseNormals[v + 2];
      var c = QuakeWebTools.IQM.cofactors(m);
      for (var axis = 0; axis < 3; ++axis) {
        surface.vertices[v + axis] = m[axis * 4] * x + m[axis * 4 + 1] * y + m[axis * 4 + 2] * z + m[axis * 4 + 3];
        surface.normals[v + axis] = c[axis * 3] * nx + c[axis * 3 + 1] * ny + c[axis * 3 + 2] * nz;
      }
    }
  });
  this._updateGroup();
};

QuakeWebTools.IQM.prototype._updateGroup = QuakeWebTools.MD5Mesh.prototype._updateGroup;
QuakeWebTools.IQM.prototype._getBounds = QuakeWebTools.MD5Mesh.prototype._getBounds;
QuakeWebTools.IQM.prototype.center = QuakeWebTools.MD5Mesh.prototype.center;
QuakeWebTools.IQM.prototype.toThreeGroup = QuakeWebTools.MD5Mesh.prototype.toThreeGroup;

QuakeWebTools.IQM.prototype.toString = function() {
  return "IQM: '" + this.filename + "', " + this.surfaces.length + " meshes, " + this.joints.length + " bones, " +
    this.animations.length + " animations";
};
