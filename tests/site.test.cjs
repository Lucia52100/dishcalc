'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');

function read(relativePath) {
  return fs.readFileSync(path.join(root, relativePath), 'utf8').replace(/\r\n/g, '\n');
}

function assertFile(relativePath) {
  const target = path.join(root, relativePath);
  assert.ok(fs.existsSync(target), `缺少文件：${relativePath}`);
  assert.ok(fs.statSync(target).isFile(), `不是普通文件：${relativePath}`);
  assert.ok(fs.statSync(target).size > 0, `文件为空：${relativePath}`);
}

function localReferences(html) {
  return [...html.matchAll(/\b(?:href|src)="([^"]+)"/g)]
    .map((match) => match[1])
    .filter((ref) => !/^(?:[a-z][a-z0-9+.-]*:|\/\/|#)/i.test(ref))
    .map((ref) => ref.split('#')[0].split('?')[0])
    .filter(Boolean);
}

test('发布所需文件完整存在', () => {
  const files = [
    'index.html',
    'styles.css',
    'src/calc.js',
    'src/app.js',
    'sw.js',
    'manifest.webmanifest',
    'README.md',
    'LICENSE',
    'docs/GUIDE.html',
    'docs/docs.css',
    'docs/screenshots/hero-desktop.png',
    'docs/screenshots/seed-desktop.png',
    'docs/screenshots/split-phone.png',
    'assets/favicon.svg',
    'assets/icon-192.png',
    'assets/icon-512.png',
    'assets/apple-touch-icon.png',
  ];
  files.forEach(assertFile);
});

test('两个页面都带严格 CSP，且不依赖内联样式或内联脚本', () => {
  const pages = [
    { file: 'index.html', scriptRule: "script-src 'self'" },
    { file: 'docs/GUIDE.html', scriptRule: "script-src 'none'" },
  ];

  for (const { file, scriptRule } of pages) {
    const html = read(file);
    const meta = html.match(/<meta http-equiv="Content-Security-Policy" content="([^"]+)">/);
    assert.ok(meta, `${file} 缺少 CSP`);
    const policy = meta[1];
    assert.ok(policy.includes("default-src 'self'"), `${file} default-src`);
    assert.ok(policy.includes(scriptRule), `${file} script-src`);
    assert.ok(policy.includes("style-src 'self'"), `${file} style-src`);
    assert.ok(policy.includes("connect-src 'none'"), `${file} connect-src`);
    assert.ok(policy.includes("object-src 'none'"), `${file} object-src`);
    assert.ok(policy.includes("base-uri 'none'"), `${file} base-uri`);
    assert.ok(policy.includes("form-action 'none'"), `${file} form-action`);
    assert.doesNotMatch(policy, /unsafe-inline|unsafe-eval/, `${file} CSP 不允许降级`);
    assert.doesNotMatch(html, /\sstyle\s*=/i, `${file} 不应使用 style 属性`);
    assert.doesNotMatch(html, /<[^>]+\son[a-z]+\s*=/i, `${file} 不应注册内联事件`);
  }

  assert.doesNotMatch(read('docs/GUIDE.html'), /<script\b/i, '指南必须保持纯静态');
  const scripts = [...read('index.html').matchAll(/<script\b([^>]*)>/gi)];
  assert.deepEqual(
    scripts.map((match) => match[1].match(/\bsrc="([^"]+)"/i)?.[1] ?? '(inline)'),
    ['src/calc.js', 'src/app.js'],
  );
});

test('主页和指南中的本地资源与页内跳转目标都有落点', () => {
  for (const file of ['index.html', 'docs/GUIDE.html']) {
    const html = read(file);
    const base = path.dirname(path.join(root, file));
    const ids = new Set([...html.matchAll(/\bid="([^"]+)"/g)].map((match) => match[1]));

    for (const ref of localReferences(html)) {
      const target = path.resolve(base, ref);
      assert.ok(fs.existsSync(target), `${file} 的本地引用不存在：${ref}`);
    }
    for (const match of html.matchAll(/\bhref="#([^"]+)"/g)) {
      assert.ok(ids.has(match[1]), `${file} 的锚点不存在：#${match[1]}`);
    }
  }

  const index = read('index.html');
  assert.ok(index.includes('href="docs/GUIDE.html"'));
  assert.ok(!index.includes('href="docs/GUIDE.md"'), '主页应链接到带样式的离线指南');
  const guide = read('docs/GUIDE.html');
  assert.ok(guide.includes('href="../index.html#calculator"'));
  assert.ok(guide.includes('id="calculator"') === false, '计算器 id 位于主页而不是指南');
  assert.ok(index.includes('id="calculator"'), '返回链接应回到主页计算器');
});

test('manifest 可安装，PNG 图标尺寸与声明一致', () => {
  const manifest = JSON.parse(read('manifest.webmanifest'));
  assert.equal(manifest.short_name, '皿算');
  assert.equal(manifest.display, 'standalone');
  assert.equal(manifest.start_url, './');
  assert.equal(manifest.scope, './');
  assert.ok(manifest.icons.length >= 2);
  for (const icon of manifest.icons) {
    assertFile(icon.src);
    const bytes = fs.readFileSync(path.join(root, icon.src));
    assert.equal(bytes.subarray(0, 8).toString('hex'), '89504e470d0a1a0a', `${icon.src} 不是 PNG`);
    const width = bytes.readUInt32BE(16);
    const height = bytes.readUInt32BE(20);
    assert.equal(`${width}x${height}`, icon.sizes, `${icon.src} 尺寸不符`);
  }
});

test('service worker 离线壳覆盖应用、文档与图标资源', () => {
  const sw = read('sw.js');
  const block = sw.match(/const APP_SHELL = \[([\s\S]*?)\];/);
  assert.ok(block, '未找到 APP_SHELL');
  const shell = [...block[1].matchAll(/'([^']+)'/g)].map((match) => match[1]);
  const expected = [
    './',
    './index.html',
    './styles.css',
    './src/calc.js',
    './src/app.js',
    './manifest.webmanifest',
    './docs/GUIDE.html',
    './docs/docs.css',
    './assets/favicon.svg',
    './assets/icon-192.png',
    './assets/icon-512.png',
    './assets/apple-touch-icon.png',
  ];
  for (const entry of expected) {
    assert.ok(shell.includes(entry), `APP_SHELL 未预缓存：${entry}`);
    assert.ok(fs.existsSync(path.resolve(root, entry)), `APP_SHELL 文件不存在：${entry}`);
  }
  assert.ok(sw.includes("request.method !== 'GET'"));
  assert.ok(sw.includes('url.origin !== self.location.origin'));
  assert.ok(sw.includes('/sw.js'));
  assert.ok(sw.includes("request.mode === 'navigate'"));
  assert.ok(sw.includes('caches.delete(key)'), '新版本应清理旧壳缓存');
});

test('计算器自身没有网络上报入口，只在本地存储与剪贴板间工作', () => {
  const calc = read('src/calc.js');
  const app = read('src/app.js');
  for (const [name, source] of [['calc.js', calc], ['app.js', app]]) {
    assert.doesNotMatch(source, /\bfetch\s*\(|XMLHttpRequest|WebSocket|EventSource|\bsendBeacon\b/, `${name} 不应发起网络请求`);
    assert.doesNotMatch(source, /document\.cookie|indexedDB|navigator\.geolocation|getUserMedia/, `${name} 不应访问无关数据`);
  }
  assert.doesNotMatch(calc, httpsPattern(), '纯计算模块不应带外部 URL');
  assert.ok(app.includes("navigator.serviceWorker.register('./sw.js')"));
  assert.ok(app.includes('navigator.clipboard.writeText(text)'));
  assert.ok(app.includes('window.localStorage.getItem(STORAGE_KEY)'));
});

test('公开文档与包信息保持一致，不含占位地址', () => {
  const pkg = JSON.parse(read('package.json'));
  const calc = read('src/calc.js');
  assert.equal(pkg.version, calc.match(/VERSION:\s*'([^']+)'/)[1]);
  assert.equal(pkg.license, 'MIT');
  assert.ok(pkg.scripts.test.includes('tests/site.test.cjs'));
  assert.ok(pkg.scripts.package);
  const readme = read('README.md');
  assert.ok(readme.includes('https://lucia52100.github.io/dishcalc/'));
  assert.ok(readme.includes('docs/screenshots/hero-desktop.png'));
  assert.doesNotMatch(readme, /YOUR[_-]?USERNAME|REPLACE_ME|example\.com|TODO/i);
  assert.ok(read('LICENSE').includes('MIT License'));
});

function httpsPattern() {
  return /https?:\/\//i;
}
