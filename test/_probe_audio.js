const { chromium } = require('playwright');
const http = require('http');
const fs = require('fs');
const path = require('path');
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.json': 'application/json', '.png': 'image/png' };
const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1');
    let p = path.join(__dirname, url.pathname === '/' ? '/../index.html' : url.pathname === '/game.js' ? '/../game.js' : '/..' + url.pathname);
    p = path.normalize(p);
    if (!p.startsWith(path.normalize(path.join(__dirname, '..')))) { res.statusCode = 403; res.end(); return; }
    fs.readFile(p, (err, data) => {
        if (err) { res.statusCode = 404; res.end(); return; }
        res.setHeader('Content-Type', MIME[path.extname(p)] || 'application/octet-stream');
        res.end(data);
    });
});
server.listen(8765, '127.0.0.1');

(async () => {
    const browser = await chromium.launch();
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, hasTouch: true, isMobile: true });
    const page = await context.newPage();
    await page.goto('http://127.0.0.1:8765/?debug=1');
    await page.waitForFunction(() => window.GPT && window.GPT.state, { timeout: 10000 });

    const before = await page.evaluate(() => ({ ctx: !!window.GPT.audio.ctx, muted: window.GPT.audio.muted, music: window.GPT.audio.musicPlaying }));
    console.log('before gesture:', JSON.stringify(before));

    const modeBtn = await page.evaluate(() => { const b = window.GPT.state.ui.modeButtons.find((b) => b.key === '1p'); return { x: b.x + b.width / 2, y: b.y + b.height / 2 }; });
    await page.mouse.click(modeBtn.x, modeBtn.y);
    await page.waitForTimeout(200);
    const charBtn = await page.evaluate(() => { const b = window.GPT.state.ui.characterButtons.find((b) => b.key === 'miles'); return { x: b.x + b.width / 2, y: b.y + b.height / 2 }; });
    await page.mouse.click(charBtn.x, charBtn.y);
    await page.waitForTimeout(200);
    const startBtn = await page.evaluate(() => { const b = window.GPT.state.ui.startButton; return { x: b.x + b.width / 2, y: b.y + b.height / 2 }; });
    await page.mouse.click(startBtn.x, startBtn.y);
    await page.waitForTimeout(300);

    const after = await page.evaluate(() => ({
        ctx: !!window.GPT.audio.ctx,
        ctxState: window.GPT.audio.ctx ? window.GPT.audio.ctx.state : null,
        musicPlaying: window.GPT.audio.musicPlaying,
        muted: window.GPT.audio.muted,
        tension: window.GPT.audio.tension
    }));
    console.log('after START tap:', JSON.stringify(after));

    await page.waitForTimeout(500);
    const after2 = await page.evaluate(() => ({ musicPlaying: window.GPT.audio.musicPlaying, sStep: window.GPT.audio._musicStep }));
    console.log('500ms later:', JSON.stringify(after2));
    await browser.close(); server.close();
})().catch(e => { console.error(e); process.exit(1); });
