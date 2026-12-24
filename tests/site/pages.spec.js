// Every page opens without script errors or missing files. New pages are picked up by themselves.
const fs = require('node:fs');
const path = require('node:path');
const { test, expect, root, repoFiles } = require('./helpers');

const REDIRECTS = ['demo/qtubetest/play.html', 'qrack/index.html'];
const WIDER_THAN_A_PHONE = ['namemaker/index.html']; // sets its own zoomed-out phone scale

const pages = [...repoFiles].filter(file => file.endsWith('.html') && !REDIRECTS.includes(file));
const source = file => fs.readFileSync(path.join(root, file), 'utf8');
const listings = pages.filter(file => source(file).includes('listing.js') && file !== 'skyboxes.html');
const tools = pages.filter(file => !listings.includes(file));

for (const file of tools) {
    test(`${file} opens on a phone`, async ({ page }) => {
        await page.setViewportSize({ width: 375, height: 800 });
        await page.goto(`/${file.replace(/index\.html$/, '')}`);
        await expect(page).toHaveTitle(/\S/);

        if (!WIDER_THAN_A_PHONE.includes(file)) {
            const width = await page.evaluate(() => document.documentElement.scrollWidth);
            expect(width, 'page is wider than the screen').toBeLessThanOrEqual(375);
        }
    });
}

// When a file picker lists types iPhones know (.png) next to ones they don't (.md3), iOS only
// lets you pick the known ones. Listing application/octet-stream as well allows any file.
test('file pickers work on iPhones', () => {
    const known = /^(image|text)\/|^\.(png|jpe?g|gif|bmp|webp|avif|hdr|svg|tga|txt)$/i;
    const broken = tools.flatMap(file => [...source(file).matchAll(/accept="([^"]+)"/g)]
        .map(([, accept]) => accept.split(',').map(type => type.trim()))
        .filter(types => types.some(type => known.test(type)) && !types.every(type => known.test(type))
            && !types.includes('application/octet-stream'))
        .map(types => `${file}: ${types}`));
    expect(broken).toEqual([]);
});

for (const file of tools.filter(file => source(file).includes('type="file"'))) {
    test(`${file} survives a file dropped beside the box`, async ({ page }) => {
        await page.goto(`/${file.replace(/index\.html$/, '')}`);
        const blocked = await page.evaluate(() => ['dragover', 'drop'].map(type => {
            const dataTransfer = new DataTransfer();
            dataTransfer.items.add(new File(['x'], 'x.txt'));
            const event = new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer });
            document.body.dispatchEvent(event);
            return event.defaultPrevented;
        }));
        expect(blocked).toEqual([true, true]);
    });
}

test('file listings show their folder', async ({ page }) => {
    test.setTimeout(120_000);
    expect(listings.length).toBeGreaterThan(50);
    for (const file of listings) {
        await test.step(file, async () => {
            await page.goto(`/${file}`);
            await expect(page.locator('#directoryHeading')).toHaveText(`Index of /${path.dirname(file)}`);
            await expect(page.locator('#fileList tr')).toHaveText([/^folder/, /^example\.bsp\s*2\.00 KB$/]);
        });
    }
});
