// Each tool gets a good file, an empty one and a damaged one. Good files must produce the
// right result; bad ones must produce a message the visitor can see.
const { test, expect, STATUS_URL, choose, download } = require('./helpers');
const samples = require('./samples');

const empty = Buffer.alloc(0);
const junk = Buffer.alloc(500, 7);
const BAD = { empty, damaged: junk };

test('PAK Tool lists a PAK', async ({ page }) => {
    await page.goto('/pak/');
    await choose(page, '#packfile', ['my <b>maps</b>.pak', samples.pak([['readme.txt', 'hello'], ['gfx/a.lmp', samples.lmp]])]);
    await expect(page.locator('#viewing-text')).toContainText('Viewing: my <b>maps</b>.pak');
    await expect(page.locator('#packfilecontents')).toContainText('readme.txt');
});

test('PAK Tool previews IQM models', async ({ page }) => {
    await page.goto('/pak/');
    await choose(page, '#packfile', ['models.pak', samples.pak([
        ['progs/still.iqm', samples.stillIqm()], ['progs/moving.iqm', samples.iqm()], ['progs/bad.iqm', junk],
    ])]);
    await expect(page.locator('.md3-preview-container canvas')).toHaveCount(2);
    const damaged = page.locator('#packfilecontents tr').last();
    await damaged.scrollIntoViewIfNeeded(); // previews load once they are on screen
    await expect(damaged).toContainText('Unable to render model preview.');
});

test('PAK Tool flags incomplete files', async ({ page }) => {
    const pak = samples.pak([['a.txt', 'hello'], ['b.txt', 'hello']]);
    pak.writeInt32LE(9999, pak.length - 4); // b.txt now runs past the end
    await page.goto('/pak/');
    await choose(page, '#packfile', ['cut.pak', pak]);
    await expect(page.locator('#viewing-text')).toContainText('Damaged: 1 of 2 files are incomplete');
});

for (const [kind, contents] of Object.entries(BAD)) {
    for (const extension of ['pak', 'pk3']) {
        test(`PAK Tool reports ${kind} .${extension}`, async ({ page, seen }) => {
            await page.goto('/pak/');
            await choose(page, '#packfile', [`bad.${extension}`, contents]);
            await expect(page.locator('#viewing-text')).toHaveText(`Could not open: bad.${extension}`);
            expect(seen.alerts).toHaveLength(1);
        });
    }
}

test('LMP Converter converts both ways', async ({ page }) => {
    await page.goto('/lmp/');
    const made = await download(page, () => choose(page, '#fileInput', ['pic.v2.tga', samples.tga()]));
    expect(made.name).toBe('pic.v2.lmp');
    expect(made.bytes.readInt32LE(0)).toBe(2);
    expect(made.bytes[8]).toBe(made.bytes[9]); // blue row on top...
    expect(made.bytes[8]).not.toBe(made.bytes[10]); // ...red row below

    const back = await download(page, () => choose(page, '#lmpInput', ['pic.lmp', samples.lmp]));
    expect(back.name).toBe('pic.tga');
    expect(back.bytes).toHaveLength(18 + 2 * 2 * 3);

    const conchars = await download(page, () => choose(page, '#lmpPngInput', ['conchars.lmp', Buffer.alloc(16384)]));
    expect(conchars.name).toBe('conchars.png');
});

for (const [kind, contents] of Object.entries(BAD)) {
    test(`LMP Converter reports ${kind} files`, async ({ page }) => {
        await page.goto('/lmp/');
        for (const [input, zone, name] of [
            ['#fileInput', '#imgDropZone', 'bad.tga'],
            ['#fileInput', '#imgDropZone', 'bad.png'],
            ['#lmpInput', '#lmpDropZone', 'bad.lmp'],
            ['#paletteInput', '#paletteDropZone', 'bad.pal'],
        ]) {
            await choose(page, input, [name, contents]);
            await expect(page.locator(zone)).toContainText(`Could not use ${name}`);
        }
    });
}

test('TGA Converter converts both ways', async ({ page }) => {
    const input = '#universal-converter input';
    await page.goto('/tga/');
    expect((await download(page, () => choose(page, input, ['a.tga', samples.tga()]))).name).toBe('a.png');
    const made = await download(page, () => choose(page, input, ['b.png', samples.png(2, 2)]));
    expect(made.name).toBe('b.tga');
    expect(made.bytes.readUInt16LE(12)).toBe(2);
});

for (const [kind, contents] of Object.entries(BAD)) {
    test(`TGA Converter reports ${kind} files`, async ({ page, seen }) => {
        await page.goto('/tga/');
        await choose(page, '#universal-converter input', ['bad.tga', contents]);
        await expect.poll(() => seen.alerts.join()).toContain('bad.tga');
    });
}

test('Quake Web Tools opens each kind of file', async ({ page, seen }) => {
    for (const [name, contents] of [
        ['map.bsp', samples.bsp()], ['armor.mdl', samples.mdl()], ['item.md3', samples.md3()], ['item.iqm', samples.stillIqm()], ['pic.lmp', samples.lmp],
        ['tex.wad', samples.wad(['metal'])],
    ]) {
        await page.goto('/qwt/');
        await choose(page, '#file_input', [name, contents]);
        await expect(page.locator('canvas, article img').first(), name).toBeVisible();
    }
    expect(seen.alerts).toEqual([]);
});

test("Quake Web Tools plays an IQM's own animations", async ({ page, seen }) => {
    await page.goto('/qwt/');
    await choose(page, '#file_input', ['flag.iqm', samples.iqm()], ['skin.png', samples.png(8, 8)]);
    const picker = page.locator('#file-content select');
    await expect(picker.locator('option')).toHaveText(['None (default pose)', 'wave', 'grow']);
    await expect(picker).toHaveValue('0');
    await picker.selectOption('grow');
    await picker.selectOption('None (default pose)');
    await choose(page, '#file_input', ['old.iqm', samples.iqm({ version: 1 })]);
    await expect.poll(() => seen.alerts.join()).toContain('only version 2 is supported');
});

for (const [kind, contents] of Object.entries(BAD)) {
    test(`Quake Web Tools reports ${kind} files`, async ({ page, seen }) => {
        await page.goto('/qwt/');
        for (const extension of ['bsp', 'mdl', 'md3', 'iqm', 'pak', 'pk3', 'wad', 'pcx', 'spr']) {
            await choose(page, '#file_input', [`bad.${extension}`, contents]);
            await expect.poll(() => seen.alerts.length, `bad.${extension}`).toBe(1);
            seen.alerts.length = 0;
        }
    });
}

test('MDL Tool opens a model and builds one from an SVG and from text', async ({ page }) => {
    await page.goto('/mdl/');
    await choose(page, '#asset-input', ['armor.mdl', samples.mdl()]);
    await expect(page.locator('#model-status')).toContainText('armor.mdl');
    await choose(page, '#asset-input', ['shape.svg', samples.svg]); // needs earcut
    const status = page.locator('#svg-import-status');
    await expect(status).toContainText('Generated MDL: 16 verts, 12 tris.'); // the square, as a box
    await page.click('#svg-text-generate'); // needs opentype.js
    await expect(status).toContainText(/Generated MDL: (?!16 )\d+ verts/);
});

for (const [kind, contents] of Object.entries(BAD)) {
    test(`MDL Tool reports ${kind} files`, async ({ page }) => {
        await page.goto('/mdl/');
        for (const name of ['bad.mdl', 'bad.pak', 'bad.lmp']) {
            await choose(page, '#asset-input', [name, contents]);
            await expect(page.locator('#viewport-overlay')).toContainText(name);
        }
        await choose(page, '#asset-input', ['bad.svg', contents]);
        await expect(page.locator('#svg-import-status')).toContainText('Failed to load SVG');
    });
}

test('MD3 / IQM Viewer shows an MD3', async ({ page }) => {
    await page.goto('/md3/');
    await choose(page, '#md3Input', ['ITEM.MD3', samples.md3()]);
    await expect(page.locator('#message')).toHaveText('Add a .png or .jpg texture to see its skin.');
    await choose(page, '#md3Input', ['skin.png', samples.md3Skin()]);
    await expect(page.locator('#message')).toHaveText('');
});

test('MD3 / IQM Viewer shows an IQM and its animations', async ({ page }) => {
    const animations = page.locator('#animationBox');
    await page.goto('/md3/');
    await choose(page, '#md3Input', ['FLAG.IQM', samples.iqm()]);
    await expect(page.locator('#message')).toHaveText('Add a .png or .jpg texture to see its skin.');
    await expect(animations).toBeVisible();
    await page.selectOption('#animations', 'grow');
    await choose(page, '#md3Input', ['skin.png', samples.md3Skin()]);
    await expect(page.locator('#message')).toHaveText('');
    await expect(page.locator('#animations')).toHaveValue('1'); // a new skin doesn't restart it
    await choose(page, '#md3Input', ['item.iqm', samples.stillIqm()]);
    await expect(animations).toBeHidden();
});

for (const [kind, contents] of Object.entries(BAD)) {
    test(`MD3 / IQM Viewer reports ${kind} files`, async ({ page }) => {
        await page.goto('/md3/');
        await choose(page, '#md3Input', ['bad.md3', contents]);
        await expect(page.locator('#message')).toHaveText('bad.md3 is not a valid MD3 model.');
        await choose(page, '#md3Input', ['bad.iqm', contents]);
        await expect(page.locator('#message')).toHaveText('bad.iqm is not a valid IQM model.');
    });
}

test('MD5 Viewer takes its files one at a time', async ({ page }) => {
    const input = 'input[type=file]';
    const message = page.locator('#message');
    await page.goto('/md5/');
    await choose(page, input, ['p.md5mesh', samples.md5mesh()]);
    await expect(message).toHaveText('Now add an .md5anim animation and a texture (.png, .jpg or .lmp).');
    await choose(page, input, ['p.md5anim', samples.md5anim()]);
    await expect(message).toHaveText('Now add a texture (.png, .jpg or .lmp).');
    await choose(page, input, ['p.lmp', samples.md5Skin()]);
    await expect(message).toHaveText('');
});

for (const [kind, contents] of Object.entries(BAD)) {
    test(`MD5 Viewer reports ${kind} files`, async ({ page }) => {
        const good = { mesh: samples.md5mesh(), anim: samples.md5anim(), skin: samples.md5Skin() };
        await page.goto('/md5/');
        for (const [part, name] of [['mesh', 'bad.md5mesh'], ['anim', 'bad.md5anim'], ['skin', 'bad.png']]) {
            const files = { mesh: ['p.md5mesh', good.mesh], anim: ['p.md5anim', good.anim], skin: ['p.lmp', good.skin] };
            files[part] = [name, contents];
            await choose(page, 'input[type=file]', ...Object.values(files));
            await expect(page.locator('#message')).toHaveText(`Could not read ${name}.`);
        }
    });
}

test('BSP to SVG draws a map', async ({ page }) => {
    await page.goto('/svg/');
    await choose(page, '#bspFile', ['MAP.BSP', samples.bsp()]);
    await page.click('#generateButton');
    await expect(page.locator('.svg-container svg')).toBeVisible();
    expect((await download(page, () => page.click('#downloadButton'))).name).toBe('MAP.svg');
    await choose(page, '#entFile', ['other.ent', '{\n"classname" "worldspawn"\n}\n']);
    await expect(page.locator('#status')).toContainText('other.ent');
});

for (const [kind, contents] of Object.entries(BAD)) {
    test(`BSP to SVG reports ${kind} files`, async ({ page }) => {
        await page.goto('/svg/');
        await choose(page, '#bspFile', ['bad.bsp', contents]);
        await page.click('#generateButton');
        await expect(page.locator('#status')).toContainText('Error');
        await expect(page.locator('#downloadButton')).toBeDisabled();
    });
}

test('VIS Tool computes a map', async ({ page }) => {
    await page.goto('/vis/');
    await choose(page, '#bspInput', ['map.bsp', samples.bsp()]);
    const made = await download(page, () => page.click('#runBtn'));
    expect(made.name).toBe('map.bsp');
    expect(made.bytes.readInt32LE(0)).toBe(29);
});

for (const [kind, contents] of Object.entries(BAD)) {
    test(`VIS Tool reports ${kind} files and keeps the loaded map`, async ({ page, seen }) => {
        await page.goto('/vis/');
        await choose(page, '#bspInput', ['map.bsp', samples.bsp()]);
        await choose(page, '#bspInput', ['bad.bsp', contents]);
        await expect.poll(() => seen.alerts.join()).toContain('Error parsing BSP');
        await choose(page, '#prtInput', ['bad.prt', contents]);
        await expect.poll(() => seen.alerts.join()).toContain('Error parsing PRT');
        await expect(page.locator('#fileInfo')).toContainText('map.bsp');
    });
}

test('WADCleaver splits a WAD', async ({ page }) => {
    await page.goto('/wad/');
    await choose(page, '#file', ['set.wad', samples.wad(['Metal_1', 'metal_2', '*water_1'])]);
    await page.fill('#outFolder', 'mine');
    await page.click('#run');
    for (const name of ['set_Metal.wad', 'set_metal_2.wad', 'set__water.wad']) {
        await expect(page.locator('#log')).toContainText(`Prepared ${name}`);
    }
    expect((await download(page, () => page.click('#downloadZip'))).name).toBe('mine.zip');
});

for (const [kind, contents] of Object.entries(BAD)) {
    test(`WADCleaver reports ${kind} files`, async ({ page }) => {
        await page.goto('/wad/');
        await choose(page, '#file', ['bad.wad', contents]);
        await expect(page.locator('#log')).toContainText('ERROR:');
        await expect(page.locator('#run')).toBeDisabled();
    });
}

test('IP Log Viewer reads a log', async ({ page }) => {
    await page.goto('/iplog/');
    await choose(page, '#fileInput', ['iplog.dat', samples.ipLog]);
    await expect(page.locator('main')).toContainText('bob');
    await expect(page.locator('main')).toContainText('1.2.3.xxx');
});

test('IP Log Viewer reports an empty file', async ({ page }) => {
    await page.goto('/iplog/');
    await choose(page, '#fileInput', ['iplog.dat', empty]);
    await expect(page.locator('#status')).toContainText('0 raw records');
});

test('Save Inspector reads a save', async ({ page }) => {
    await page.goto('/sav/');
    await choose(page, '#fileInput', ['s0.sav', samples.save]);
    await expect(page.locator('#status')).toHaveText('Parsed 1 savegame.');
    await expect(page.locator('main')).toContainText('e1m1');
});

test('Demo Tool reads a demo', async ({ page }) => {
    await page.goto('/demo/');
    await choose(page, '#fileInput', ['run.dem', samples.demo]);
    await expect(page.locator('#status')).toHaveText('Parsed 1 demo.');
});

for (const [kind, contents] of Object.entries(BAD)) {
    test(`Save Inspector and Demo Tool report ${kind} files`, async ({ page }) => {
        await page.goto('/sav/');
        await choose(page, '#fileInput', ['bad.sav', contents]);
        await expect(page.locator('#status')).toHaveText('Unable to parse the selected savegames.');
        await page.goto('/demo/');
        await choose(page, '#fileInput', ['bad.dem', contents]);
        await expect(page.locator('#status')).toHaveText('Unable to parse the selected demos.');
    });
}

test('QPakMan opens a PAK and a WAD', async ({ page }) => {
    await page.goto('/qpakman/');
    await choose(page, '#archiveInput', ['a.pak', samples.pak([['gfx/pic.lmp', samples.lmp]])]);
    await expect(page.locator('main')).toContainText('gfx/pic.lmp');
    await choose(page, '#archiveInput', ['a.wad', samples.wad(['metal'])]);
    await expect(page.locator('main')).toContainText('metal');
});

for (const [kind, contents] of Object.entries(BAD)) {
    test(`QPakMan reports ${kind} files`, async ({ page }) => {
        await page.goto('/qpakman/');
        for (const name of ['bad.pak', 'bad.wad']) {
            await page.click('#clearLog');
            await choose(page, '#archiveInput', [name, contents]);
            await expect(page.locator('#log')).toContainText('[ERROR]');
        }
    });
}

test('Skybox Creator makes a skybox', async ({ page }) => {
    await page.goto('/skybox/');
    await choose(page, '#fileInput', ['sky.png', samples.png(64, 32)]);
    await expect(page.locator('#renderButton')).toBeEnabled();
    await page.selectOption('#faceSize', { index: 0 });
    await page.click('#renderButton');
    await expect(page.locator('#zipButton')).toBeEnabled({ timeout: 20_000 });
    expect((await download(page, () => page.click('#zipButton'))).name).toMatch(/\.zip$/);
});

for (const [kind, contents] of Object.entries(BAD)) {
    test(`Skybox Creator reports ${kind} files`, async ({ page }) => {
        await page.goto('/skybox/');
        await choose(page, '#fileInput', ['bad.png', contents]);
        await expect(page.locator('#status')).toHaveClass(/error/);
    });
}

test('LIT Reverse Engineer, Texture Trimmer and BSP Forge read a map', async ({ page }) => {
    await page.goto('/lit/');
    await choose(page, '#fileInput', ['map.bsp', samples.bsp()]);
    await page.click('#analyzeBtn');
    await expect(page.locator('#output .section').nth(2)).toBeVisible();
    await expect(page.locator('#output')).not.toContainText('Error:');
    await page.setViewportSize({ width: 375, height: 800 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);

    await page.goto('/bsptrim/');
    await choose(page, '#fileInput', ['map.bsp', samples.bsp()]);
    await page.click('#trimButton');
    await expect(page.locator('#status')).toContainText('Finished.');

    await page.goto('/decompile/');
    await choose(page, '#fileInput', ['map.bsp', samples.bsp()]);
    await page.click('#decompileButton');
    const made = await download(page, () => page.click('#downloadButton'));
    expect(made.name).toMatch(/\.map$/);
    expect(made.bytes.toString()).toContain('"classname" "worldspawn"');
});

for (const [kind, contents] of Object.entries(BAD)) {
    test(`LIT Reverse Engineer, Texture Trimmer and BSP Forge report ${kind} files`, async ({ page }) => {
        await page.goto('/lit/');
        await choose(page, '#fileInput', ['bad.bsp', contents]);
        await page.click('#analyzeBtn');
        await expect(page.locator('#output')).toContainText('Error:');

        await page.goto('/bsptrim/');
        await choose(page, '#fileInput', ['bad.bsp', contents]);
        await page.click('#trimButton');
        await expect(page.locator('#status')).toHaveClass(/error/);

        await page.goto('/decompile/');
        await choose(page, '#fileInput', ['bad.bsp', contents]);
        await page.click('#decompileButton');
        await expect(page.locator('#fileStatus')).toHaveText(/fail|error|invalid/i);
    });
}

test('Name Maker opens a name file and reports a failed save', async ({ page, seen }) => {
    await page.goto('/namemaker/');
    await choose(page, '#fileInput', ['<i>me</i>.cfg', 'name "bob"\n']);
    await expect(page.locator('#dropZone')).toHaveText('Viewing: <i>me</i>.cfg');
    await page.click('#saveButton'); // the save server is unreachable here
    await expect.poll(() => seen.alerts.join()).toContain('could not be saved');
});

test('Player Notify sends one alert, and none after Stop', async ({ page, seen }) => {
    await page.goto('/notify/');
    await page.fill('#webhook', 'https://discord.com/api/webhooks/1/test');
    await page.fill('#targets', 'busy.test:26000');
    await page.uncheck('#stopAfterAlert');

    // Hold the first check open, press Stop, then let it finish
    let release;
    const held = new Promise(resolve => { release = resolve; });
    await page.route(STATUS_URL, async route => { await held; await route.fallback(); });
    await page.click('#start');
    await page.click('#stop');
    release();
    await expect(page.locator('#start')).toBeEnabled();
    expect(seen.webhooks).toBe(0);

    await page.click('#start');
    await expect(page.locator('tr[data-key="busy.test:26000"]')).toContainText('bob');
    await expect.poll(() => seen.webhooks).toBe(1);
});
