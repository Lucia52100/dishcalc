'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');

function read(relativePath) {
  return fs.readFileSync(path.join(root, relativePath), 'utf8').replace(/\r\n/g, '\n');
}

function pngSize(relativePath) {
  const bytes = fs.readFileSync(path.join(root, relativePath));
  assert.equal(bytes.subarray(0, 8).toString('hex'), '89504e470d0a1a0a', `${relativePath} 不是 PNG`);
  return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) };
}

test('视觉系统换成冷白实验台与深青读屏，不再使用暖纸、陶土与衬线标题', () => {
  const css = read('styles.css');
  const docsCss = read('docs/docs.css');
  assert.match(css.trimStart().split('\n')[0], /^\/\* Hallmark · v2\.0\.0/, 'styles.css 首行应为 Hallmark 方向戳');
  for (const [name, sheet] of [['styles.css', css], ['docs/docs.css', docsCss]]) {
    assert.ok(sheet.includes('#eaf2f0'), `${name} 缺少冷白实验台底色 token`);
    assert.ok(sheet.includes('#062e31'), `${name} 缺少深青读屏 token`);
    assert.ok(sheet.includes('#e04a36'), `${name} 缺少细胞红强调 token`);
    assert.doesNotMatch(sheet, /#faf9f5|#f4efe2|#faf9f5|--clay|--coral|--paper\b/i, `${name} 仍残留暖纸/陶土旧主题`);
    assert.doesNotMatch(sheet, /noto-serif-sc|Dish Serif|Noto Serif SC/i, `${name} 不应再依赖衬线标题字体`);
  }
  assert.match(css, /:root\s*\{[\s\S]*--bench:\s*#eaf2f0/, '底色应通过 :root token 声明');
  assert.match(css, /:root\s*\{[\s\S]*--readout:\s*#062e31/, '深青读屏色应通过 :root token 声明');
  assert.doesNotMatch(css, /transition:\s*all/i, '不得使用 transition: all');
  assert.doesNotMatch(css, /100vw/i, '不得使用 100vw');
  assert.match(css, /overflow-x:\s*clip/, 'html/body 应使用 overflow-x: clip 防止横向溢出');
});

test('首页文案为完整陈述，旧标题与问句钩子全部移除', () => {
  const html = read('index.html');
  const text = html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
  for (const old of [
    '先把数值算清楚',
    '三类培养计算，先把数值算清楚',
    '实验记录旁的三个提示',
    '暖象牙纸',
    '陶土色',
  ]) {
    assert.ok(!html.includes(old), `旧文案仍存在：${old}`);
  }
  assert.ok(text.includes('从实测值算出铺板配方、传代体积与倍增时间'), '缺少新的 H1 完整陈述');
  assert.ok(!/[？?]/.test(text), '可见文案不应使用问句钩子');
  assert.doesNotMatch(html, /class="eyebrow"/, '不应保留旧式眉标');
  assert.ok(html.includes('id="openIntro"'), '页头缺少「工具介绍」入口');
  assert.equal((html.match(/id="openIntro"/g) || []).length, 1);
  assert.match(html, /<button[^>]*id="openIntro"[^>]*>\s*工具介绍\s*<\/button>/);
});

test('工具介绍 dialog 收纳用途、默认示例、公式、适用边界与离线说明', () => {
  const html = read('index.html');
  const dialog = html.match(/<dialog\b[\s\S]*?<\/dialog>/);
  assert.ok(dialog, '缺少原生 <dialog> 工具介绍');
  const markup = dialog[0];
  assert.match(markup, /id="introDialog"/);
  assert.match(markup, /aria-labelledby="introTitle"/);
  assert.match(markup, /aria-describedby="introSummary"/);
  for (const id of ['introTitle', 'introSummary', 'closeIntro', 'closeIntroBottom']) {
    assert.ok(markup.includes(`id="${id}"`), `dialog 缺少 #${id}`);
  }
  const text = markup.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
  for (const needle of [
    '用途', '默认示例', '公式', '适用边界',
    'V_total', 'V_old = V ÷ r', 'DT = h ÷ PD',
    '1 : r', '0.066 mL', '16 h', '指数增长', '不构成医疗建议', '仅保存在本机',
  ]) {
    assert.ok(text.includes(needle) || markup.includes(needle), `工具介绍缺少：${needle}`);
  }
  assert.ok(markup.includes('href="docs/GUIDE.html"'), 'dialog 应能继续打开完整指南');
  assert.ok(!/\sstyle\s*=/i.test(markup), 'dialog 不得使用内联 style');
  assert.ok(!/<script\b/i.test(markup), 'dialog 不得内嵌脚本');
});

test('app.js 处理 dialog 的关闭、遮罩、Esc、焦点返回与滚动锁', () => {
  const app = read('src/app.js');
  for (const needle of [
    'showModal()',
    'dialog-open',
    "addEventListener('close'",
    "addEventListener('cancel'",
    "event.target === introDialog",
    'introReturnFocus',
    'closeIntro',
    'closeIntroBottom',
  ]) {
    assert.ok(app.includes(needle), `app.js 缺少 dialog 逻辑：${needle}`);
  }
  assert.match(app, /copyResult|copyRecipe/, '复制逻辑保持');
  assert.ok(app.includes('resetCurrentMode'), '重置与撤销逻辑保持');
});

test('PWA 清单、包信息与新主题和定位一致', () => {
  const manifest = JSON.parse(read('manifest.webmanifest'));
  assert.equal(manifest.short_name, '皿算');
  assert.equal(manifest.lang, 'zh-CN');
  assert.equal(manifest.background_color, '#eaf2f0');
  assert.equal(manifest.theme_color, '#07383b');
  assert.match(manifest.description, /铺板配制/);
  assert.match(manifest.description, /本机/);
  assert.ok(manifest.description.length <= 120, 'manifest description 应简洁');
  const pkg = JSON.parse(read('package.json'));
  assert.match(pkg.description, /铺板配制/);
  assert.match(pkg.description, /本机/);
  assert.match(pkg.scripts.test, /tests\/redesign\.test\.cjs/);
  const index = read('index.html');
  assert.match(index, /<meta name="theme-color" content="#07383b">/);
  assert.match(index, /<title>皿算 DishCalc｜/);
  assert.doesNotMatch(index, /先把数值算清楚|三类培养计算，一处完成/);
});

test('Service Worker 缓存版本已更新并清理旧壳，不再预缓存衬线字体', () => {
  const sw = read('sw.js');
  assert.ok(sw.includes("const VERSION = 'dishcalc-v1.1.0-lab-bench';"), 'SW VERSION 应升级');
  assert.ok(!sw.includes('dishcalc-v1.0.2-lab-bench'), 'SW 不应保留旧版本号');
  assert.ok(!sw.includes('noto-serif-sc.woff2'), '未使用的衬线字体应移出离线壳');
  assert.ok(sw.includes('noto-sans-sc.woff2'), '正文中文字体仍在离线壳内');
  assert.ok(sw.includes('caches.delete(key)'));
  assert.ok(sw.includes('self.skipWaiting()'));
  assert.ok(sw.includes('self.clients.claim()'));
  assert.ok(!fs.existsSync(path.join(root, 'assets/fonts/noto-serif-sc.woff2')), '未使用的衬线字体文件应移除');
});

test('指南同步更新为冷白实验台文案与样式，公式/范围/边界保持', () => {
  const guide = read('docs/GUIDE.html');
  const text = guide.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
  assert.ok(!/[？?]/.test(text), '指南可见文案不应使用问句');
  assert.ok(!guide.includes('数字是算出来的'), '指南旧标题应移除');
  assert.ok(!guide.includes('BENCH NOTES'), '旧眉标应移除');
  assert.ok(text.includes('公式、单位与适用边界'), '指南 H1 应为完整陈述');
  // 数学口径、范围与模型边界不因改版而丢失。
  for (const needle of [
    'q = 1 + p / 100',
    'V_total = V × W × q ÷ 1000',
    'V_old = V ÷ r',
    'V_new = V − V_old',
    'fold = Nₜ ÷ N₀',
    'PD = log₂(fold)',
    'DT = h ÷ PD',
    '不是实际损耗率',
    '1 / (1 − L/100)',
    '1.01–100',
    '不构成医疗建议',
    '0.1–1,000,000 h',
  ]) {
    assert.ok(text.includes(needle) || guide.includes(needle), `指南缺少口径：${needle}`);
  }
  const docsCss = read('docs/docs.css');
  assert.match(docsCss, /#eaf2f0/);
  assert.match(docsCss, /#062e31/);
});

test('README 定位、工具介绍与新截图同步，旧暖纸描述清除', () => {
  const readme = read('README.md');
  for (const stale of ['暖象牙纸', '陶土色', '陶土', '暖象牙', '墨色结果卡']) {
    assert.ok(!readme.includes(stale), `README 仍残留旧视觉描述：${stale}`);
  }
  assert.match(readme, /冷白|深青/);
  assert.match(readme, /工具介绍/);
  assert.ok(readme.includes('docs/screenshots/hero-desktop.png'));
  assert.ok(readme.includes('docs/screenshots/mobile.png'));
  assert.ok(readme.includes('tests/browser_acceptance.py'));
  assert.ok(readme.includes('tests/redesign.test.cjs'));

  // 新版真实单屏截图：桌面 1440×900、手机 390×844，不是长截图。
  assert.deepEqual(pngSize('docs/screenshots/hero-desktop.png'), { width: 1440, height: 900 });
  assert.deepEqual(pngSize('docs/screenshots/mobile.png'), { width: 390, height: 844 });
  for (const shot of ['seed-desktop.png', 'split-phone.png', 'guide-desktop.png', 'guide-mobile.png']) {
    const size = pngSize(`docs/screenshots/${shot}`);
    assert.ok(size.width >= 390 && size.height >= 700, `${shot} 尺寸异常：${JSON.stringify(size)}`);
  }
});
