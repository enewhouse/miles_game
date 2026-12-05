const { chromium } = require('playwright');
const http = require('http');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const PORT = 8767;
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.json': 'application/json', '.png': 'image/png', '.jpg': 'image/jpeg' };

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
    let failures = 0;
    const check = (ok, label, extra) => { console.log(ok ? 'PASS' : 'FAIL', ':', label, extra || ''); if (!ok) failures++; };
    try {
        const context = await browser.newContext({ viewport: { width: 900, height: 600 } });
        const page = await context.newPage();
        const errors = [];
        page.on('pageerror', (e) => errors.push(String(e)));
        await page.goto('http://127.0.0.1:' + PORT + '/?debug=1');
        await page.waitForFunction(() => window.GPT && window.GPT.state);
        await page.evaluate(() => window.GPT.startMatch());
        await page.waitForFunction(() => window.GPT.state.phase === 'playing');
        await page.waitForTimeout(300);

        // scenario 1: Benji holds block (q), a homed pickle must be deflected, no damage
        await page.evaluate(() => {
            const s = window.GPT.state;
            const benji = s.players[0], miles = s.players[1];
            benji.x = 400; benji.y = 300;
            miles.x = 700; miles.y = 325;
            window.dispatchEvent(new KeyboardEvent('keydown', { key: 'q' }));
            miles.shoot(0, {});
            const p = s.projectiles[s.projectiles.length - 1];
            window.__p = p;
            window.__iv = setInterval(() => {
                if (!p || !p.isActive || p.blockedAt) { clearInterval(window.__iv); return; }
                p.x = benji.x + benji.width / 2 - 20;
                p.y = benji.y + benji.height / 2;
                p.vx = 6; p.vy = 0;
            }, 16);
        });
        await page.waitForTimeout(900);
        const r1 = await page.evaluate(() => {
            clearInterval(window.__iv);
            const s = window.GPT.state;
            return {
                health: s.healths.benji,
                blocking: s.players[0].isBlocking,
                shield: s.players[0].shield,
                blockedAt: window.__p ? window.__p.blockedAt : null,
                vx: window.__p ? window.__p.vx : null
            };
        });
        check(r1.health === 5, 'blocked player takes no damage', JSON.stringify(r1));
        check(r1.blockedAt != null && r1.vx < 0, 'pickle was deflected (vx flipped)', JSON.stringify(r1));
        check(r1.shield < 1, 'shield drained while blocking', 'shield=' + r1.shield.toFixed(2));

        // scenario 2: same shot without block must damage
        await page.evaluate(() => {
            window.dispatchEvent(new KeyboardEvent('keyup', { key: 'q' }));
        });
        await page.waitForTimeout(600); // let shield regen a bit and block state drop
        await page.evaluate(() => {
            const s = window.GPT.state;
            const benji = s.players[0], miles = s.players[1];
            benji.isBlocking = false;
            benji.invulnerableUntil = 0;
            miles.x = 700; miles.y = 325;
            miles.shoot(0, {});
            const p = s.projectiles[s.projectiles.length - 1];
            window.__p2 = p;
            window.__iv2 = setInterval(() => {
                if (!p || !p.isActive || window.GPT.state.healths.benji < 5) { clearInterval(window.__iv2); return; }
                p.x = benji.x + benji.width / 2 - 20;
                p.y = benji.y + benji.height / 2;
                p.vx = 6; p.vy = 0;
            }, 16);
        });
        await page.waitForTimeout(900);
        const r2 = await page.evaluate(() => {
            clearInterval(window.__iv2);
            return { health: window.GPT.state.healths.benji };
        });
        check(r2.health < 5, 'unblocked player takes damage', JSON.stringify(r2));

        // scenario 3: touch BLOCK button exists and registers
        const btn = await page.evaluate(() => {
            const b = window.GPT._touchButtonsFor().find((b) => b.control === 'block');
            return b ? { side: b.side, x: b.x, y: b.y } : null;
        });
        check(!!btn, 'touch BLOCK button exists', JSON.stringify(btn));
        if (btn) {
            await page.evaluate(([x, y]) => {
                const cv = document.getElementById('gameCanvas');
                cv.dispatchEvent(new PointerEvent('pointerdown', { pointerType: 'touch', pointerId: 9, clientX: x, clientY: y, bubbles: true, cancelable: true }));
            }, [btn.x, btn.y]);
            const held = await page.evaluate(() => window.GPT._touchState[0].block === true || window.GPT._touchState[1].block === true);
            check(held, 'touch BLOCK button sets block state');
            await page.evaluate(([x, y]) => {
                const cv = document.getElementById('gameCanvas');
                cv.dispatchEvent(new PointerEvent('pointerup', { pointerType: 'touch', pointerId: 9, clientX: x, clientY: y, bubbles: true, cancelable: true }));
            }, [btn.x, btn.y]);
        }

        check(errors.length === 0, 'no page errors', errors.join(' | '));
    } finally {
        await browser.close();
        server.close();
    }
    process.exit(failures ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });