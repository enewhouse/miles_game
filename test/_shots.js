const { chromium } = require('playwright');
const http = require('http');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const PORT = 8766;
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.json': 'application/json', '.png': 'image/png' };

function startStaticServer(root, port) {
    return new Promise((resolve, reject) => {
        const server = http.createServer((req, res) => {
            const url = new URL(req.url, 'http://127.0.0.1');
            let p = path.join(root, decodeURIComponent(url.pathname) === '/' ? '/index.html' : decodeURIComponent(url.pathname));
            fs.readFile(p, (err, data) => {
                if (err) { res.statusCode = 404; res.end('not found'); return; }
                res.setHeader('Content-Type', MIME[path.extname(p)] || 'application/octet-stream');
                res.end(data);
            });
        });
        server.on('error', reject);
        server.listen(port, '127.0.0.1', () => resolve(server));
    });
}

async function main() {
    const server = await startStaticServer(ROOT, PORT);
    const browser = await chromium.launch();
    try {
        const context = await browser.newContext({ viewport: { width: 900, height: 600 }, deviceScaleFactor: 2, hasTouch: true, isMobile: true });
        const page = await context.newPage();
        await page.goto('http://127.0.0.1:' + PORT + '/?debug=1');
        await page.waitForFunction(() => window.GPT && window.GPT.state && window.GPT.state.phase);
        await page.waitForTimeout(800);
        const shot = (name) => page.screenshot({ path: path.join(ROOT, 'test/screenshots', name) });
        const clickState = async (key, find) => {
            await page.mouse.click(...await page.evaluate(([k, f]) => {
                const list = window.GPT.state.ui[k];
                const b = f ? list.find((x) => x.key === f) : list;
                return [b.x + b.width / 2, b.y + b.height / 2];
            }, [key, find]));
        };

        await shot('polish_start.png');

        await clickState('modeButtons', '2p');
        await page.waitForTimeout(300);
        await shot('polish_start2p.png');

        await clickState('startButton');
        await page.waitForFunction(() => window.GPT.state.phase === 'playing');
        await page.waitForTimeout(1200);
        await shot('polish_gameplay.png');

        // mid-flight projectile
        await page.evaluate(() => {
            const s = window.GPT.state;
            const p = s.players[0];
            if (p && p.facing !== undefined) {
                window.GPT._spawnProjectile ? window.GPT._spawnProjectile(p) : null;
            }
        });
        await page.waitForTimeout(2500);
        await shot('polish_gameplay2.png');

        // pause overlay
        await page.keyboard.press('KeyP');
        await page.waitForTimeout(400);
        await shot('polish_pause.png');
        await page.keyboard.press('KeyP');

        // game over
        await page.evaluate(() => window.GPT._setGameOver('Miles Wins!', ['Rounds: 2 - 1', 'A pickle-fueled rivalry!'], 'miles'));
        await page.waitForTimeout(600);
        await shot('polish_gameover.png');

        // round transition
        await page.evaluate(() => window.GPT.state.phase === 'gameover' && window.GPT.goToMainMenu && window.GPT.goToMainMenu());
        await page.waitForTimeout(300);
    } finally {
        await browser.close();
        server.close();
    }
}

main().then(() => process.exit(0)).catch((e) => { console.error(e); process.exit(1); });