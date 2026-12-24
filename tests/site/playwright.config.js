// Opens the site in a real browser. Run with: npm ci && npm test
// It uses the Chrome installed on your computer; GitHub's runs use Playwright's own Chromium.
const { defineConfig, devices } = require('@playwright/test');

const port = 8792;

module.exports = defineConfig({
    fullyParallel: true,
    forbidOnly: Boolean(process.env.CI),
    retries: process.env.CI ? 1 : 0, // outside scripts load from public servers, which can hiccup
    reporter: process.env.CI ? [['list'], ['github']] : 'list',
    use: {
        ...devices['Desktop Chrome'],
        channel: process.env.CI ? undefined : 'chrome',
        baseURL: `http://127.0.0.1:${port}`,
    },
    webServer: {
        command: `python3 -m http.server ${port} --bind 127.0.0.1 --directory ../..`,
        url: `http://127.0.0.1:${port}/index.html`,
        reuseExistingServer: false,
        stderr: 'ignore',
    },
});
