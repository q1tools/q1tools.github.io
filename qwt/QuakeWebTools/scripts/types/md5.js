var QuakeWebTools = QuakeWebTools || {};

/**
* Helpers shared by MD5 meshes and animations. Both are text files.
* @static
*/
QuakeWebTools.MD5 = {};

/**
* Splits MD5 text into strings, brackets and words, dropping comments.
* @constructor
* @param {String} filename Used in error messages.
* @param {ArrayBuffer} arraybuffer Raw file data.
*/
QuakeWebTools.MD5.Reader = function(filename, arraybuffer) {
  var text = new TextDecoder("utf-8").decode(new Uint8Array(arraybuffer));
  // the exporter's command line isn't needed, and may contain unescaped quotes
  text = text.replace(/^[ \t]*commandline\b.*$/m, "");
  this.filename = filename;
  this.tokens = text.match(/"[^"]*"|\/\/[^\n]*|[(){}]|[^\s(){}"]+/g) || [];
  this.tokens = this.tokens.filter(function(token) { return token.substring(0, 2) !== "//"; });
  this.pos = 0;

  if (this.next() !== "MD5Version" || this.number() !== 10) {
    this.fail("not an MD5 version 10 file");
  }
};

QuakeWebTools.MD5.Reader.prototype.fail = function(reason) {
  throw new Error("Invalid MD5 file '" + this.filename + "': " + reason + ".");
};

QuakeWebTools.MD5.Reader.prototype.atEnd = function() {
  return this.pos >= this.tokens.length;
};

QuakeWebTools.MD5.Reader.prototype.next = function() {
  if (this.atEnd()) this.fail("the file is incomplete");
  return this.tokens[this.pos++];
};

QuakeWebTools.MD5.Reader.prototype.expect = function(expected) {
  var token = this.next();
  if (token !== expected) this.fail("expected '" + expected + "' but found '" + token + "'");
};

/** Consumes a closing brace if it is next, to end a block. */
QuakeWebTools.MD5.Reader.prototype.blockEnds = function() {
  if (this.atEnd()) this.fail("the file is incomplete");
  if (this.tokens[this.pos] !== "}") return false;
  this.pos++;
  return true;
};

QuakeWebTools.MD5.Reader.prototype.number = function() {
  var token = this.next();
  var value = Number(token);
  if (!isFinite(value)) this.fail("expected a number but found '" + token + "'");
  return value;
};

QuakeWebTools.MD5.Reader.prototype.string = function() {
  return this.next().replace(/^"|"$/g, "");
};

/** Reads "( a b c )". */
QuakeWebTools.MD5.Reader.prototype.vector = function(size) {
  var values = [];
  this.expect("(");
  for (var i = 0; i < size; ++i) values.push(this.number());
  this.expect(")");
  return values;
};

/**
* Read a Quake LMP picture as a model skin. Unlike other pictures, skins have no
* transparent color.
* @return {ImageData}
*/
QuakeWebTools.MD5.readLmpSkin = function(name, arraybuffer) {
  var IU = QuakeWebTools.ImageUtil;
  var image = IU.getImageData(name, arraybuffer);
  if (!(image.width > 0 && image.height > 0 && image.pixels.length >= image.width * image.height)) {
    throw new Error("'" + name + "' is not an LMP picture.");
  }

  var output = new ImageData(image.width, image.height);
  var isRGB = image.pixel_type === IU.PIXELTYPE_RGB;
  var colors = isRGB ? image.pixels : QuakeWebTools.DEFAULT_PALETTE.colors;
  for (var i = 0; i < image.width * image.height; ++i) {
    var c = 3 * (isRGB ? i : image.pixels[i]);
    output.data[4 * i] = colors[c];
    output.data[4 * i + 1] = colors[c + 1];
    output.data[4 * i + 2] = colors[c + 2];
    output.data[4 * i + 3] = 255;
  }
  return output;
};

/** Quaternions are stored as x, y, z only; w is always the negative root. */
QuakeWebTools.MD5.quaternion = function(x, y, z) {
  return [x, y, z, -Math.sqrt(Math.max(0, 1 - x * x - y * y - z * z))];
};

QuakeWebTools.MD5.multiply = function(a, b) {
  return [
    a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1],
    a[3] * b[1] + a[1] * b[3] + a[2] * b[0] - a[0] * b[2],
    a[3] * b[2] + a[2] * b[3] + a[0] * b[1] - a[1] * b[0],
    a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2]
  ];
};

QuakeWebTools.MD5.rotate = function(q, x, y, z) {
  var tx = 2 * (q[1] * z - q[2] * y);
  var ty = 2 * (q[2] * x - q[0] * z);
  var tz = 2 * (q[0] * y - q[1] * x);
  return [
    x + q[3] * tx + q[1] * tz - q[2] * ty,
    y + q[3] * ty + q[2] * tx - q[0] * tz,
    z + q[3] * tz + q[0] * ty - q[1] * tx
  ];
};

/**
* Work out smooth normals for a surface.
* @param {Float32Array} pos Vertex positions.
* @param {Uint32Array} indices Triangles, wound clockwise.
* @return {Float32Array}
*/
QuakeWebTools.MD5.smoothNormals = function(pos, indices) {
  var normals = new Float32Array(pos.length);
  var shared = {}; // vertices split along texture seams share one normal
  var keys = [];
  for (var v = 0; v < pos.length / 3; ++v) {
    keys[v] = [0, 1, 2].map(function(axis) { return Math.round(pos[v * 3 + axis] * 1000); }).join();
    shared[keys[v]] = [0, 0, 0];
  }

  for (var i = 0; i < indices.length; i += 3) {
    var a = indices[i], b = indices[i + 1], c = indices[i + 2];
    var ab = [0, 1, 2].map(function(axis) { return pos[b * 3 + axis] - pos[a * 3 + axis]; });
    var ac = [0, 1, 2].map(function(axis) { return pos[c * 3 + axis] - pos[a * 3 + axis]; });
    var normal = [
      ac[1] * ab[2] - ac[2] * ab[1],
      ac[2] * ab[0] - ac[0] * ab[2],
      ac[0] * ab[1] - ac[1] * ab[0]
    ];
    [a, b, c].forEach(function(v) {
      for (var axis = 0; axis < 3; ++axis) shared[keys[v]][axis] += normal[axis];
    });
  }

  keys.forEach(function(key, v) {
    var n = shared[key];
    var length = Math.sqrt(n[0] * n[0] + n[1] * n[1] + n[2] * n[2]) || 1;
    normals.set([n[0] / length, n[1] / length, n[2] / length], v * 3);
  });
  return normals;
};

/**
* Build one mesh from an MD5Mesh or IQM, with a material per surface. For pages with a newer
* three.js than Quake Web Tools has; that one uses toThreeGroup.
* @param {Object} THREE
* @param {QuakeWebTools.MD5Mesh|QuakeWebTools.IQM} model
* @return {THREE.Mesh} Call mesh.userData.pose(joints) to move it, as with model.pose.
*/
QuakeWebTools.MD5.createMesh = function(THREE, model) {
  var vertexCount = model.surfaces.reduce(function(total, surface) { return total + surface.vertices.length / 3; }, 0);
  var positions = new THREE.BufferAttribute(new Float32Array(vertexCount * 3), 3);
  var normals = new THREE.BufferAttribute(new Float32Array(vertexCount * 3), 3);
  var uvs = new Float32Array(vertexCount * 2);
  var indices = [];
  var materials = [];
  var geometry = new THREE.BufferGeometry();
  var firstVertex = 0;

  model.surfaces.forEach(function(surface, index) {
    uvs.set(surface.uvs, firstVertex * 2);
    geometry.addGroup(indices.length, surface.indices.length, index);
    for (var i = 0; i < surface.indices.length; i += 3) {
      // Quake triangles are clockwise; three.js would show their back faces
      indices.push(
        firstVertex + surface.indices[i],
        firstVertex + surface.indices[i + 2],
        firstVertex + surface.indices[i + 1]
      );
    }
    materials.push(new THREE.MeshStandardMaterial({ color: 0xdddddd, metalness: 0.1, roughness: 0.75 }));
    firstVertex += surface.vertices.length / 3;
  });
  geometry.setAttribute("position", positions);
  geometry.setAttribute("normal", normals);
  geometry.setAttribute("uv", new THREE.BufferAttribute(uvs, 2));
  geometry.setIndex(indices);

  var mesh = new THREE.Mesh(geometry, materials);
  mesh.frustumCulled = false; // animations can move it outside its original bounds
  mesh.userData.shaderNames = model.surfaces.map(function(surface) { return surface.shader; });
  mesh.userData.pose = function(joints) {
    var offset = 0;
    model.pose(joints);
    model.surfaces.forEach(function(surface) {
      positions.array.set(surface.vertices, offset);
      normals.array.set(surface.normals, offset);
      offset += surface.vertices.length;
    });
    positions.needsUpdate = true;
    normals.needsUpdate = true;
  };
  mesh.userData.pose(null);
  return mesh;
};

/**
* MD5 mesh (.md5mesh): a skeleton and the surfaces attached to it.
* Has the same viewer interface as QuakeWebTools.MD3.
* @constructor
* @param {String} path File path/name.
* @param {ArrayBuffer} arraybuffer Raw file data.
*/
QuakeWebTools.MD5Mesh = function(path, arraybuffer) {
  this.filename = QuakeWebTools.FileUtil.getFilename(path);
  this.viewScale = 0.096; // MD3 stores 64 steps per unit, so this matches its size on screen
  this.viewDistance = 2.2; // starting distance, in multiples of the radius
  this.boundingRadius = 1;
  this.joints = [];
  this.surfaces = [];
  this._group = null;

  this._parse(new QuakeWebTools.MD5.Reader(this.filename, arraybuffer));
  this._buildNormals();
  this.pose(null);

  var bounds = this._getBounds();
  this.boundingRadius = bounds.radius || this.boundingRadius;
};

QuakeWebTools.MD5Mesh.prototype._parse = function(reader) {
  var numJoints = 0;

  while (!reader.atEnd()) {
    switch (reader.next()) {
      case "numJoints":
        numJoints = reader.number();
        break;
      case "joints":
        reader.expect("{");
        while (!reader.blockEnds()) {
          var name = reader.string();
          var parent = reader.number();
          var t = reader.vector(3);
          var q = reader.vector(3);
          this.joints.push({ name: name, parent: parent, t: t, q: QuakeWebTools.MD5.quaternion(q[0], q[1], q[2]) });
        }
        break;
      case "mesh":
        this.surfaces.push(this._parseSurface(reader));
        break;
    }
  }

  if (!this.surfaces.length) reader.fail("it contains no mesh");
  if (!this.joints.length || this.joints.length !== numJoints) reader.fail("bones are missing");

  for (var i = 0; i < this.surfaces.length; ++i) {
    var surface = this.surfaces[i];
    var numVerts = surface.verts.length;
    var usable = surface.verts.every(function(vert) {
      return vert && vert.start >= 0 && vert.count > 0 && vert.start + vert.count <= surface.weights.length;
    }) && surface.weights.every(function(weight) {
      return weight && this.joints[weight.joint];
    }, this) && surface.triangles.every(function(index) {
      return index >= 0 && index < numVerts;
    });
    if (!usable) reader.fail("mesh " + i + " refers to data that isn't there");

    surface.vertices = new Float32Array(numVerts * 3);
    surface.normals = new Float32Array(numVerts * 3);
    surface.uvs = new Float32Array(numVerts * 2);
    surface.indices = new Uint32Array(surface.triangles);
    for (var v = 0; v < numVerts; ++v) surface.uvs.set(surface.verts[v].uv, v * 2);
  }
};

QuakeWebTools.MD5Mesh.prototype._parseSurface = function(reader) {
  var surface = { shader: "", verts: [], triangles: [], weights: [] };

  reader.expect("{");
  while (!reader.blockEnds()) {
    switch (reader.next()) {
      case "shader":
        surface.shader = reader.string();
        break;
      case "vert":
        reader.number();
        var uv = reader.vector(2);
        surface.verts.push({ uv: uv, start: reader.number(), count: reader.number() });
        break;
      case "tri":
        reader.number();
        surface.triangles.push(reader.number(), reader.number(), reader.number());
        break;
      case "weight":
        reader.number();
        surface.weights.push({ joint: reader.number(), bias: reader.number(), pos: reader.vector(3), normal: [0, 0, 0] });
        break;
    }
  }
  return surface;
};

/**
* The format has no normals, so work out smooth ones in the default pose and store
* them relative to each bone, ready to follow the skeleton.
*/
QuakeWebTools.MD5Mesh.prototype._buildNormals = function() {
  var MD5 = QuakeWebTools.MD5;
  this.pose(null);

  this.surfaces.forEach(function(surface) {
    var normals = MD5.smoothNormals(surface.vertices, surface.indices);
    surface.verts.forEach(function(vert, v) {
      for (var w = vert.start; w < vert.start + vert.count; ++w) {
        var q = this.joints[surface.weights[w].joint].q;
        surface.weights[w].normal =
          MD5.rotate([-q[0], -q[1], -q[2], q[3]], normals[v * 3], normals[v * 3 + 1], normals[v * 3 + 2]);
      }
    }, this);
  }, this);
};

/**
* Move the vertices to match a skeleton.
* @param {Array=} joints Bones from MD5Anim.getJoints, or null for the default pose.
*/
QuakeWebTools.MD5Mesh.prototype.pose = function(joints) {
  var rotate = QuakeWebTools.MD5.rotate;
  joints = joints || this.joints;

  for (var s = 0; s < this.surfaces.length; ++s) {
    var surface = this.surfaces[s];
    for (var v = 0; v < surface.verts.length; ++v) {
      var vert = surface.verts[v];
      var x = 0, y = 0, z = 0, nx = 0, ny = 0, nz = 0;
      for (var w = vert.start; w < vert.start + vert.count; ++w) {
        var weight = surface.weights[w];
        var joint = joints[weight.joint];
        var p = rotate(joint.q, weight.pos[0], weight.pos[1], weight.pos[2]);
        var n = rotate(joint.q, weight.normal[0], weight.normal[1], weight.normal[2]);
        x += (p[0] + joint.t[0]) * weight.bias;
        y += (p[1] + joint.t[1]) * weight.bias;
        z += (p[2] + joint.t[2]) * weight.bias;
        nx += n[0] * weight.bias;
        ny += n[1] * weight.bias;
        nz += n[2] * weight.bias;
      }
      surface.vertices[v * 3] = x;
      surface.vertices[v * 3 + 1] = y;
      surface.vertices[v * 3 + 2] = z;
      surface.normals[v * 3] = nx;
      surface.normals[v * 3 + 1] = ny;
      surface.normals[v * 3 + 2] = nz;
    }
  }
  this._updateGroup();
};

/** Copy the current pose to the meshes on screen, if there are any. */
QuakeWebTools.MD5Mesh.prototype._updateGroup = function() {
  if (!this._group) return;
  this.surfaces.forEach(function(surface, s) {
    var attributes = this._group.children[s].geometry.attributes;
    attributes.position.array.set(surface.vertices);
    attributes.position.needsUpdate = true;
    attributes.normal.array.set(surface.normals);
    attributes.normal.needsUpdate = true;
  }, this);
};

QuakeWebTools.MD5Mesh.prototype._getBounds = function() {
  var mins = [Infinity, Infinity, Infinity];
  var maxs = [-Infinity, -Infinity, -Infinity];
  this.surfaces.forEach(function(surface) {
    for (var i = 0; i < surface.vertices.length; ++i) {
      mins[i % 3] = Math.min(mins[i % 3], surface.vertices[i]);
      maxs[i % 3] = Math.max(maxs[i % 3], surface.vertices[i]);
    }
  });
  var size = [0, 1, 2].map(function(axis) { return maxs[axis] - mins[axis]; });
  return {
    center: [0, 1, 2].map(function(axis) { return (mins[axis] + maxs[axis]) / 2; }),
    radius: Math.sqrt(size[0] * size[0] + size[1] * size[1] + size[2] * size[2]) / 2
  };
};

/** Put the middle of the current pose at the middle of the view. */
QuakeWebTools.MD5Mesh.prototype.center = function() {
  var center = this._getBounds().center;
  this._group.position.set(-center[0], -center[1], -center[2]);
};

/**
* Build a THREE.Object3D representing all surfaces.
* @param {THREE.Texture=} texture Optional shared texture.
*/
QuakeWebTools.MD5Mesh.prototype.toThreeGroup = function(texture) {
  this._group = null;
  this.pose(null); // an earlier viewer may have left it mid-animation

  // surfaces have the same layout as MD3 ones
  this._group = QuakeWebTools.MD3.prototype.toThreeGroup.call(this, texture);
  this._group.children.forEach(function(mesh) {
    mesh.frustumCulled = false; // animations can move it outside its original bounds
  });
  this.center();

  var outer = new THREE.Object3D();
  outer.add(this._group);
  return outer;
};

QuakeWebTools.MD5Mesh.prototype.toString = function() {
  return "MD5Mesh: '" + this.filename + "', " + this.surfaces.length + " meshes, " + this.joints.length + " bones";
};

/**
* MD5 animation (.md5anim).
* @constructor
* @param {String} path File path/name.
* @param {ArrayBuffer} arraybuffer Raw file data.
*/
QuakeWebTools.MD5Anim = function(path, arraybuffer) {
  this.filename = QuakeWebTools.FileUtil.getFilename(path);
  this.frameRate = 24;
  this.joints = [];
  this.frames = [];

  this._parse(new QuakeWebTools.MD5.Reader(this.filename, arraybuffer));
};

QuakeWebTools.MD5Anim.prototype._parse = function(reader) {
  var numFrames = 0;
  var numJoints = 0;
  var numComponents = 0;
  var base = [];

  while (!reader.atEnd()) {
    switch (reader.next()) {
      case "numFrames":
        numFrames = reader.number();
        break;
      case "numJoints":
        numJoints = reader.number();
        break;
      case "frameRate":
        this.frameRate = reader.number() || this.frameRate;
        break;
      case "numAnimatedComponents":
        numComponents = reader.number();
        break;
      case "hierarchy":
        reader.expect("{");
        while (!reader.blockEnds()) {
          this.joints.push({ name: reader.string(), parent: reader.number(), flags: reader.number(), start: reader.number() });
        }
        break;
      case "baseframe":
        reader.expect("{");
        while (!reader.blockEnds()) {
          base.push(reader.vector(3).concat(reader.vector(3)));
        }
        break;
      case "frame":
        var index = reader.number();
        var values = [];
        reader.expect("{");
        while (!reader.blockEnds()) values.push(reader.number());
        this.frames[index] = values;
        break;
    }
  }

  if (!this.joints.length || this.joints.length !== numJoints || base.length !== numJoints) {
    reader.fail("bones are missing");
  }
  if (!numFrames || this.frames.length !== numFrames) reader.fail("frames are missing");
  for (var f = 0; f < numFrames; ++f) {
    if (!this.frames[f] || this.frames[f].length < numComponents) reader.fail("frame " + f + " is incomplete");
  }

  this.joints.forEach(function(joint, i) {
    var animated = 0;
    for (var bit = 0; bit < 6; ++bit) {
      if (joint.flags & (1 << bit)) animated++;
    }
    if (joint.parent >= i || joint.start < 0 || (animated && joint.start + animated > numComponents)) {
      reader.fail("bone '" + joint.name + "' is not valid");
    }
    joint.base = base[i];
  });
};

/**
* Check whether this animation belongs to a mesh.
* @return {String} Why it doesn't fit, or an empty string if it does.
*/
QuakeWebTools.MD5Anim.prototype.getMismatch = function(mesh) {
  if (this.joints.length !== mesh.joints.length) {
    return "it has " + this.joints.length + " bones and the model has " + mesh.joints.length;
  }
  for (var i = 0; i < this.joints.length; ++i) {
    if (this.joints[i].parent !== mesh.joints[i].parent) {
      return "bone '" + mesh.joints[i].name + "' is connected differently";
    }
  }
  return "";
};

/** One bone relative to its parent, for a single frame. */
QuakeWebTools.MD5Anim.prototype._getLocalJoint = function(joint, frame) {
  var values = joint.base.slice();
  var next = joint.start;
  for (var bit = 0; bit < 6; ++bit) {
    if (joint.flags & (1 << bit)) values[bit] = frame[next++];
  }
  return {
    t: values.slice(0, 3),
    q: QuakeWebTools.MD5.quaternion(values[3], values[4], values[5])
  };
};

/**
* Get the skeleton at a point in time, blending between frames and looping.
* @param {Number} seconds Time since the animation started.
* @return {Array} Bones in model space, for MD5Mesh.pose.
*/
QuakeWebTools.MD5Anim.prototype.getJoints = function(seconds) {
  var MD5 = QuakeWebTools.MD5;
  var position = (seconds * this.frameRate) % this.frames.length;
  var index = Math.floor(position);
  var blend = position - index;
  var frame1 = this.frames[index];
  var frame2 = this.frames[(index + 1) % this.frames.length];
  var result = [];

  for (var i = 0; i < this.joints.length; ++i) {
    var joint = this.joints[i];
    var a = this._getLocalJoint(joint, frame1);
    var b = this._getLocalJoint(joint, frame2);

    var dot = a.q[0] * b.q[0] + a.q[1] * b.q[1] + a.q[2] * b.q[2] + a.q[3] * b.q[3];
    var sign = dot < 0 ? -1 : 1; // take the short way round
    var q = a.q.map(function(value, axis) { return value * (1 - blend) + b.q[axis] * blend * sign; });
    var length = Math.sqrt(q[0] * q[0] + q[1] * q[1] + q[2] * q[2] + q[3] * q[3]) || 1;
    q = q.map(function(value) { return value / length; });
    var t = a.t.map(function(value, axis) { return value * (1 - blend) + b.t[axis] * blend; });

    if (joint.parent >= 0) {
      var parent = result[joint.parent];
      t = MD5.rotate(parent.q, t[0], t[1], t[2]);
      t = [t[0] + parent.t[0], t[1] + parent.t[1], t[2] + parent.t[2]];
      q = MD5.multiply(parent.q, q);
    }
    result.push({ t: t, q: q });
  }
  return result;
};

QuakeWebTools.MD5Anim.prototype.toString = function() {
  return "MD5Anim: '" + this.filename + "', " + this.frames.length + " frames, " + this.joints.length + " bones";
};
