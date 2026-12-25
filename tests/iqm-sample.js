// Builds a small animated IQM: a post on bone "root" and a flag on its child bone "tip".
// "wave" turns the tip a quarter turn about z; "grow" doubles the root's size.
const POST = [[0, 0, 0], [0, 0, 10], [4, 0, 0]];
const FLAG = [[10, 0, 0], [14, 0, 0], [10, 0, 6]];

function build({ skins = false, weights = true, version = 2 } = {}) {
    const strings = ['', 'post', 'post_mat', 'flag', 'flag_mat', 'root', 'tip', 'wave', 'grow', 'FTE_SKINS', 'progs/red.tga'];
    const text = Buffer.from(strings.join('\0') + '\0');
    const name = string => Buffer.from(strings.slice(0, strings.indexOf(string)).join('\0')).length + (string ? 1 : 0);
    const uint = (...values) => { const b = Buffer.alloc(values.length * 4); values.forEach((v, i) => b.writeUInt32LE(v >>> 0, i * 4)); return b; };
    const float = (...values) => { const b = Buffer.alloc(values.length * 4); values.forEach((v, i) => b.writeFloatLE(v, i * 4)); return b; };

    const parts = [];
    let end = 124;
    const add = data => {
        const offset = end;
        const padding = Buffer.alloc((4 - data.length % 4) % 4);
        parts.push(data, padding);
        end += data.length + padding.length;
        return offset;
    };

    const ofsText = add(text);
    const ofsMeshes = add(uint(name('post'), name('post_mat'), 0, 3, 0, 1, name('flag'), name('flag_mat'), 3, 3, 1, 1));
    const arrays = [
        [0, 7, 3, add(float(...POST.flat(), ...FLAG.flat()))],
        [1, 7, 2, add(float(0, 0, 0, 1, 1, 0, 0, 0, 1, 0, 0, 1))],
    ];
    if (weights) {
        arrays.push([4, 1, 4, add(Buffer.from([0, 0, 0, 1, 1, 1].flatMap(bone => [bone, 0, 0, 0])))]);
        arrays.push([5, 1, 4, add(Buffer.from(Array(6).fill([255, 0, 0, 0]).flat()))]);
    }
    const ofsArrays = add(uint(...arrays.flatMap(([type, format, size, offset]) => [type, 0, format, size, offset])));
    const ofsTriangles = add(uint(0, 1, 2, 3, 4, 5));

    // The tip sits 10 along x from the root
    const joint = (label, parent, x) => Buffer.concat([uint(name(label), parent), float(x, 0, 0, 0, 0, 0, 1, 1, 1, 1)]);
    const ofsJoints = add(Buffer.concat([joint('root', -1, 0), joint('tip', 0, 10)]));

    // The root animates scale (channels 7 to 9), the tip animates rotation z and w (5 and 6)
    const step = 1 / 65535;
    const ofsPoses = add(Buffer.concat([
        uint(-1, 0x380), float(0, 0, 0, 0, 0, 0, 1, 1, 1, 1), float(0, 0, 0, 0, 0, 0, 0, step, step, step),
        uint(0, 0x60), float(10, 0, 0, 0, 0, 0, 0, 1, 1, 1), float(0, 0, 0, 0, 0, step, step, 0, 0, 0),
    ]));
    const quarter = Math.round(Math.SQRT1_2 * 65535);
    const frames = [
        [0, 0, 0, 0, 65535], [0, 0, 0, quarter, quarter], // wave
        [0, 0, 0, 0, 65535], [65535, 65535, 65535, 0, 65535], // grow
    ].flat();
    const ofsAnims = add(Buffer.concat([
        uint(name('wave'), 0, 2), float(10), uint(1), uint(name('grow'), 2, 2), float(0), uint(0),
    ]));
    const ofsFrames = add(Buffer.from(Uint16Array.from(frames).buffer));

    let ofsExtensions = 0;
    if (skins) { // one skin for the flag only
        const data = Buffer.concat([uint(1, 1, 0, 1, name('progs/red.tga'), 0, 0, 1), float(0.1)]);
        const ofsData = add(data);
        ofsExtensions = add(uint(name('FTE_SKINS'), data.length, ofsData, 0));
    }

    return Buffer.concat([
        Buffer.from('INTERQUAKEMODEL\0'),
        uint(version, end, 0, text.length, ofsText, 2, ofsMeshes, arrays.length, 6, ofsArrays, 2, ofsTriangles, 0,
            2, ofsJoints, 2, ofsPoses, 2, ofsAnims, 4, 5, ofsFrames, 0, 0, 0, skins ? 1 : 0, ofsExtensions),
        ...parts,
    ]);
}

module.exports = { build, POST, FLAG };
