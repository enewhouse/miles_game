const { chromium } = require('playwright');
const http = require('http');
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');
const PORT = 8766;
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.png': 'image/png' };
const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1');
    const p = path.join(ROOT, url.pathname === '/' ? '/index.html' : url.pathname);
    fs.readFile(p, (err, data) => {
        if (err) { res.statusCode = 404; res.end(); return; }
        res.setHeader('Content-Type', MIME[path.extname(p)] || 'application/octet-stream');
        res.end(data);
    });
});
server.listen(PORT, '127.0.0.1');

(async () => {
    const browser = await chromium.launch();
    const context = await browser.newContext({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 2 });
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(String(e)));
    await page.goto('http://127.0.0.1:' + PORT + '/?debug=1');
    await page.waitForFunction(() => window.GPT && window.GPT.state, { timeout: 10000 });

    // 2p mode, force benji powered
    await page.evaluate(() => {
        window.GPT.startMatch();
        window.GPT.state.players[0].powerUntil = window.GPT._gameNow() + 10000;
    });
    await page.waitForFunction(() => window.GPT.state.phase === 'playing', { timeout: 20000 });
    await page.waitForTimeout(400);

    // hold space to charge then release to fire
    await page.keyboard.down(' ');
    await page.waitForTimeout(800);
    await page.keyboard.up(' ');
    await page.waitForTimeout(120);

    const proj = await page.evaluate(() => {
        const ps = window.GPT.state.projectiles;
        const p = ps.find((p) => p.ownerKey === 'benji');
        return p ? { owner: p.ownerKey, powered: p.powered, damage: p.damage, radius: p.radius } : null;
    });
    console.log('benji powered projectile:', JSON.stringify(proj));
    console.log(proj && proj.powered && proj.damage >= 2 ? 'PASS: powered projectile fired (hot dog)' : 'FAIL');

    await page.waitForTimeout(300);
    await page.screenshot({ path: '/tmp/hotdog.png' });
    console.log('screenshot saved');
    console.log('page errors:', errors.length ? errors : 'none');
    await browser.close();
    server.close();
})().catch(e => { console.error(e); process.exit(1); });
