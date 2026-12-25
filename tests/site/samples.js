// Small valid Quake files, built here or taken from the repo
const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');
const { root } = require('./helpers');
const { build: iqm } = require('../iqm-sample');

const repoFile = name => fs.readFileSync(path.join(root, name));

const int32 = (...values) => {
    const buffer = Buffer.alloc(values.length * 4);
    values.forEach((value, i) => buffer.writeInt32LE(value, i * 4));
    return buffer;
};

const padded = (text, length) => Buffer.concat([Buffer.from(text), Buffer.alloc(length)]).subarray(0, length);

// 2x2 picture: palette colors 1 and 2 over 3 and 4
const lmp = Buffer.concat([int32(2, 2), Buffer.from([1, 2, 3, 4])]);

// 2x2 TGA stored bottom-up: blue row on top of a red row
function tga() {
    const header = Buffer.alloc(18);
    header[2] = 2;
    header.writeUInt16LE(2, 12);
    header.writeUInt16LE(2, 14);
    header[16] = 24;
    return Buffer.concat([header, Buffer.from([0, 0, 255, 0, 0, 255, 255, 0, 0, 255, 0, 0])]);
}

function png(width, height) {
    const chunk = (type, data) => {
        const body = Buffer.concat([Buffer.from(type), data]);
        const ends = Buffer.alloc(8);
        ends.writeUInt32BE(data.length, 0);
        ends.writeUInt32BE(zlib.crc32(body), 4);
        return Buffer.concat([ends.subarray(0, 4), body, ends.subarray(4)]);
    };
    const header = Buffer.alloc(13);
    header.writeUInt32BE(width, 0);
    header.writeUInt32BE(height, 4);
    header.set([8, 2], 8); // 8-bit RGB
    const row = Buffer.alloc(1 + width * 3, 90);
    row[0] = 0;
    return Buffer.concat([
        Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
        chunk('IHDR', header),
        chunk('IDAT', zlib.deflateSync(Buffer.concat(Array(height).fill(row)))),
        chunk('IEND', Buffer.alloc(0)),
    ]);
}

function pak(files) {
    const entries = [];
    let offset = 12;
    for (const [name, contents] of files) {
        entries.push(Buffer.concat([padded(name, 56), int32(offset, contents.length)]));
        offset += contents.length;
    }
    return Buffer.concat([
        Buffer.from('PACK'), int32(offset, entries.length * 64), ...files.map(file => Buffer.from(file[1])), ...entries,
    ]);
}

// WAD2 holding one 8x8 texture per name
function wad(names) {
    const size = 40 + 64 + 16 + 4 + 1;
    const textures = names.map(name =>
        Buffer.concat([padded(name, 16), int32(8, 8, 40, 104, 120, 124), Buffer.alloc(size - 40, 7)]));
    const entries = names.map((name, i) =>
        Buffer.concat([int32(12 + i * size, size, size), Buffer.from([0x44, 0, 0, 0]), padded(name, 16)]));
    return Buffer.concat([Buffer.from('WAD2'), int32(names.length, 12 + names.length * size), ...textures, ...entries]);
}

const save = [
    '5', 'the_Slipgate_Complex_kills:__0/_1', ...Array(16).fill('0'), '1', 'e1m1', '12.5', ...Array(64).fill('m'),
    '{\n"serverflags" "0"\n}', '{\n"classname" "worldspawn"\n}', '',
].join('\n');

// One record: address 1.2.3.xxx, player name "bob"
const ipLog = Buffer.concat([Buffer.from([3, 2, 1, 0]), padded('bob', 16)]);

// CD track line, then one frame holding a single svc_nop
const demo = Buffer.concat([Buffer.from('-1\n'), int32(1, 0, 0, 0), Buffer.from([1])]);

const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><path d="M1 1h8v8h-8z"/></svg>';

module.exports = {
    lmp, tga, png, pak, wad, save, ipLog, demo, svg, iqm,
    bsp: () => repoFile('maps/0-9/100m.bsp'),
    mdl: () => repoFile('tests/armor.mdl'),
    md3: () => repoFile('tests/invulner.md3'),
    stillIqm: () => repoFile('tests/invulner.iqm'),
    md3Skin: () => repoFile('tests/invulner.png'),
    md5mesh: () => repoFile('tests/player.md5mesh'),
    md5anim: () => repoFile('tests/player.md5anim'),
    md5Skin: () => repoFile('tests/player_00_00.lmp'),
};
