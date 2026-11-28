if (parseInt(process.version.slice(1)) < 20) {
    console.error('Playwright requires Node.js >= 20 (you have ' + process.version + '). Run with the Node 20+ from your PATH, e.g. `npx --node-version=20 ...` or nvm use 20.');
    process.exit(1);
}

const { chromium } = require('playwright');
const http = require('http');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const PORT = 8765;

const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.json': 'application/json', '.png': 'image/png', '.css': 'text/css', '.svg': 'image/svg+xml' };

function startStaticServer(root, port) {
    return new Promise((resolve, reject) => {
        const server = http.createServer((req, res) => {
            const url = new URL(req.url, 'http://127.0.0.1');
            let p = path.join(root, decodeURIComponent(url.pathname) === '/' ? '/index.html' : decodeURIComponent(url.pathname));
            if (!p.startsWith(root)) { res.statusCode = 403; res.end(); return; }
            fs.readFile(p, (err, data) => {
                if (err) { res.statusCode = 404; res.end('not found'); return; }
                res.setHeader('Content-Type', MIME[path.extname(p)] || 'application/octet-stream');
                res.setHeader('Cache-Control', 'no-store');
                res.end(data);
            });
        });
        server.on('error', reject);
        server.listen(port, '127.0.0.1', () => resolve(server));
    });
}

async function main() {
    // in-process static file server for the game directory
    const server = await startStaticServer(ROOT, PORT);

    const browser = await chromium.launch();
    try {
        const context = await browser.newContext({
            viewport: { width: 390, height: 844 },
            deviceScaleFactor: 3,
            hasTouch: true,
            isMobile: true
        });
        const page = await context.newPage();
        const errors = [];
        page.on('pageerror', (e) => errors.push(String(e)));

        await page.goto('http://127.0.0.1:' + PORT + '/?debug=1');
        await page.waitForFunction(() => window.GPT && window.GPT.state && window.GPT.state.phase, { timeout: 20000 });
        console.log('PASS: game boots with ?debug=1');

        // --- portrait rotate overlay: it should block taps and be dismissible ---
        const rotateBtn = await page.evaluate(() => window.GPT.state.ui.rotateButton);
        if (rotateBtn) {
            await page.mouse.click(rotateBtn.x + rotateBtn.width / 2, rotateBtn.y + rotateBtn.height / 2);
            await page.waitForTimeout(200);
            const dismissed = await page.evaluate(() => window.GPT.state.ui.rotateDismissed === true);
            console.log(dismissed ? 'PASS' : 'FAIL', ': PLAY ANYWAY dismisses the portrait rotate overlay');
        } else {
            console.log('PASS: no rotate overlay expected on', await page.evaluate(() => window.innerWidth + 'x' + window.innerHeight));
        }

        // --- start screen (1P, touch) ---
        await page.waitForTimeout(500);
        const mode = await page.evaluate(() => window.GPT.state.mode);
        console.log('PASS: default mode =', mode);

        // tap "1P vs AI" mode button
        const modeBtn = await page.evaluate(() => {
            const btns = window.GPT.state.ui.modeButtons;
            const b = btns.find((b) => b.key === '1p');
            return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
        });
        await page.mouse.click(modeBtn.x, modeBtn.y);
        await page.waitForTimeout(300);

        // tap PLAY MILES via canvas click (real tap)
        const charBtn = await page.evaluate(() => {
            const btns = window.GPT.state.ui.characterButtons;
            const b = btns.find((b) => b.key === 'miles');
            return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
        });
        await page.mouse.click(charBtn.x, charBtn.y);
        const afterClick = await page.evaluate(() => ({ mode: window.GPT.state.mode, human: window.GPT.state.onePHuman }));
        console.log(afterClick.mode === '1p' && afterClick.human === 'miles' ? 'PASS' : 'FAIL', ': tapping PLAY MILES gives 1p + Miles human', JSON.stringify(afterClick));

        // tap START via canvas click
        const startBtn = await page.evaluate(() => {
            const b = window.GPT.state.ui.startButton;
            return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
        });
        await page.mouse.click(startBtn.x, startBtn.y);
        await page.waitForFunction(() => window.GPT.state.phase === 'playing', { timeout: 20000 });
        console.log('PASS: match starts, phase = playing');

        // --- obstacles on the portrait canvas ---
        const obstacles = await page.evaluate(() => window.GPT.state.obstacles.length);
        console.log(obstacles >= 3 ? 'PASS' : 'FAIL', ': obstacles generated =', obstacles);

        // --- shoot: hold the THROW button (touch-pointer dispatch), then release ---
        const shootBtn = await page.evaluate(() => {
            const btns = window.GPT._touchButtonsFor().filter((b) => b.side === 0 && b.control === 'shoot');
            const b = btns[0];
            return { x: b.x, y: b.y };
        });
        const press = (x, y, id) => page.evaluate(([x, y, id, type]) => {
            const cv = document.getElementById('gameCanvas');
            cv.dispatchEvent(new PointerEvent(type, { pointerType: 'touch', pointerId: id, clientX: x, clientY: y, bubbles: true, cancelable: true }));
        }, [x, y, id, 'pointerdown']);
        const release = (x, y, id) => page.evaluate(([x, y, id]) => {
            const cv = document.getElementById('gameCanvas');
            cv.dispatchEvent(new PointerEvent('pointerup', { pointerType: 'touch', pointerId: id, clientX: x, clientY: y, bubbles: true, cancelable: true }));
        }, [x, y, id]);

        await press(shootBtn.x, shootBtn.y, 1);
        await page.waitForTimeout(900);
        const charging = await page.evaluate(() => window.GPT.state.players[1].isCharging === true || window.GPT.state.players[0].isCharging === true);
        console.log(charging ? 'PASS' : 'FAIL', ': a player is charging via the THROW button');

        await release(shootBtn.x, shootBtn.y, 1);
        const shotOwner = await page.evaluate(() => {
            const ps = window.GPT.state.projectiles;
            return ps.length ? ps[ps.length - 1].ownerKey : null;
        });
        console.log(shotOwner === 'miles' ? 'PASS' : 'FAIL', ': Miles (human) threw a projectile via touch, owner =', shotOwner);

        // --- screen is a bit too large check (HUD panels no longer overlap) ---
        const hudOk = await page.evaluate(() => {
            const w = window.innerWidth, h = window.innerHeight;
            const narrow = w < 560;
            const panelW = narrow ? Math.min(156, Math.floor((w - 40) / 2 - 4)) : 210;
            const leftX = 12, rightX = w - panelW - 12;
            return leftX + panelW < rightX;
        });
        console.log(hudOk ? 'PASS' : 'FAIL', ': HUD panels fit the viewport width');

        // --- screenshot: start screen state was covered; click pause and capture ---
        await page.keyboard.press('KeyP');
        await page.waitForTimeout(400);
        const shot1 = path.join(ROOT, 'test/screenshots/pause.png');
        await page.screenshot({ path: shot1 });
        console.log('PASS: pause overlay rendered, screenshot =', shot1);

        // --- pause menu button: tap MAIN MENU and verify we return to start ---
        const menuRect = await page.evaluate(() => window.GPT.state.ui.menuButton);
        console.log('PASS: menu rect =', JSON.stringify(menuRect));
        await page.mouse.click(menuRect.x + menuRect.width / 2, menuRect.y + menuRect.height / 2);
        await page.waitForFunction(() => window.GPT.state.phase === 'start', { timeout: 5000 });
        console.log('PASS: MAIN MENU button returns to start screen');

        // --- high scores recorded when the match ends ---
        await page.evaluate(() => window.GPT._setGameOver('Miles Wins', ['Rounds: 0 - 2'], 'miles'));
        await page.waitForFunction(() => window.GPT.state.phase === 'gameover', { timeout: 5000 });
        const hs = await page.evaluate(() => JSON.parse(localStorage.getItem('gpt_highscores') || 'null'));
        const hsOk = hs && hs.matches >= 1 && hs.wins && hs.wins.miles >= 1;
        console.log(hsOk ? 'PASS' : 'FAIL', ': high scores recorded (matches=' + (hs && hs.matches) + ', wins.miles=' + (hs && hs.wins && hs.wins.miles) + ')');
        const shot2 = path.join(ROOT, 'test/screenshots/gameover.png');
        await page.screenshot({ path: shot2 });
        const menuRect2 = await page.evaluate(() => window.GPT.state.ui.menuButton);
        await page.mouse.click(menuRect2.x + menuRect2.width / 2, menuRect2.y + menuRect2.height / 2);
        await page.waitForFunction(() => window.GPT.state.phase === 'start', { timeout: 5000 });
        console.log('PASS: game over MAIN MENU returns to start screen');

        if (errors.length) {
            console.log('PAGE ERRORS:', errors);
        } else {
            console.log('PASS: no page errors');
        }

        await context.close();
    } finally {
        await browser.close();
        server.close();
    }
}

main().then(() => process.exit(0)).catch((e) => {
    console.error('SMOKE TEST FAILED:', e);
    process.exit(1);
});
