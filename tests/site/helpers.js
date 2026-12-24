const { execFileSync } = require('node:child_process');
const path = require('node:path');
const { test: base, expect } = require('@playwright/test');

const root = path.join(__dirname, '../..');

// Every file in the repo, including ones a partial checkout leaves out (maps, sounds, images)
const repoFiles = new Set(
    execFileSync('git', ['ls-files', '-z'], { cwd: root, maxBuffer: 1 << 26 }).toString().split('\0').filter(Boolean)
);

const SCRIPT_HOSTS = ['cdn.jsdelivr.net', 'cdnjs.cloudflare.com', 'unpkg.com', 'ajax.googleapis.com'];

// Player Notify's feed of who is playing where
const STATUS_URL = 'https://small-meadow-0085.timbergeron.workers.dev/api/status';

const listing = {
    tree: [
        { path: 'index.html', type: 'blob', size: 10 },
        { path: 'folder', type: 'tree' },
        { path: 'example.bsp', type: 'blob', size: 2048 },
    ],
};

const servers = [
    { address: 'busy.test', port: 26000, map: 'dm3', hostname: 'Busy', players: [{ name: 'bob', type: 0 }] },
];

const test = base.extend({
    // What the page showed or sent: alert() texts and Discord posts
    seen: async ({}, use) => use({ alerts: [], webhooks: 0 }),

    page: async ({ page, seen }, use) => {
        const problems = [];
        page.on('pageerror', error => problems.push(`Script error: ${error.message}`));
        page.on('dialog', dialog => {
            seen.alerts.push(dialog.message());
            dialog.accept().catch(() => {});
        });
        page.on('requestfailed', request => {
            const { errorText } = request.failure();
            const aborted = errorText === 'net::ERR_ABORTED'; // the page moved on before it loaded
            if (SCRIPT_HOSTS.includes(new URL(request.url()).hostname) && !aborted) {
                problems.push(`Outside file failed: ${request.url()} (${errorText})`);
            }
        });
        page.on('response', response => {
            const url = new URL(response.url());
            if (response.status() < 400) return;
            if (SCRIPT_HOSTS.includes(url.hostname)) problems.push(`Outside file failed: ${url}`);
            if (url.hostname !== '127.0.0.1') return;
            const file = decodeURIComponent(url.pathname).slice(1);
            if (!repoFiles.has(file) && !repoFiles.has(`${file}index.html`)) problems.push(`Missing file: ${file}`);
        });

        // Only the site and its script hosts are really contacted. Nothing here can reach
        // Discord, a game server or GitHub's rate-limited API.
        await page.route(url => url.hostname !== '127.0.0.1' && url.protocol.startsWith('http'), route => {
            const { hostname } = new URL(route.request().url());
            const json = body => route.fulfill({ json: body, headers: { 'access-control-allow-origin': '*' } });
            if (SCRIPT_HOSTS.includes(hostname)) return route.continue();
            if (hostname === 'api.github.com') return json(listing);
            if (route.request().url() === STATUS_URL) return json(servers);
            if (hostname.endsWith('discord.com')) {
                if (route.request().method() === 'POST') seen.webhooks += 1;
                return route.fulfill({
                    status: 204,
                    headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' },
                });
            }
            return route.abort();
        });

        await use(page);
        expect(problems).toEqual([]);
    },
});

// Gives a file input some files, as if they had been picked. Each is [name, contents].
function choose(page, selector, ...files) {
    const types = { png: 'image/png', svg: 'image/svg+xml' };
    return page.locator(selector).setInputFiles(files.map(([name, contents]) => ({
        name,
        mimeType: types[name.split('.').pop().toLowerCase()] || 'application/octet-stream',
        buffer: Buffer.from(contents),
    })));
}

async function download(page, action) {
    const [file] = await Promise.all([page.waitForEvent('download'), action()]);
    const chunks = [];
    for await (const chunk of await file.createReadStream()) chunks.push(chunk);
    return { name: file.suggestedFilename(), bytes: Buffer.concat(chunks) };
}

module.exports = { test, expect, root, repoFiles, STATUS_URL, choose, download };
