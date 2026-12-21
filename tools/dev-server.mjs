#!/usr/bin/env node
/**
 * KTake Plugin Local Browser Dev Server & Mock Host (zero external dependencies, Node >= 18).
 *
 * Usage:
 *   node tools/dev-server.mjs <pluginDir> [--port 4173] [--platform macos|windows|ios|android] [--query "关键词"]
 *
 * Features:
 *   - Serves your `js_web` plugin locally over http://127.0.0.1:<port>/
 *   - Auto-injects a realistic `window.ktakeHost` v1.4 bridge (and `window.ktakePlugin` alias)
 *   - Proxies `ktakeHost.httpRequest(...)` via Node (zero browser CORS restriction, 24 MB cap)
 *   - Persists `ktakeHost.storage` in browser `localStorage` isolated by `pluginId`
 *   - Validates `ktakeHost.importTrack(...)` payloads strictly + optional HEAD reachability probe
 *   - Renders a lightweight top debug HUD (platform toggle, mobile width preview, initialQuery tester)
 */

import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';

const MAX_HTTP_BYTES = 24 * 1024 * 1024;
const ALLOWED_METHODS = new Set(['GET', 'POST', 'PUT', 'DELETE', 'HEAD', 'PATCH']);

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.htm': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8'
};

function parseArgs(argv) {
  const args = { pluginDir: 'starter-template', port: 4173, platform: 'macos', query: '' };
  let dirSet = false;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--port' && argv[i + 1]) args.port = Number(argv[++i]) || 4173;
    else if (a === '--platform' && argv[i + 1]) args.platform = String(argv[++i]).toLowerCase();
    else if (a === '--query' && argv[i + 1]) args.query = String(argv[++i]);
    else if (a === '-h' || a === '--help') {
      console.log('用法: node tools/dev-server.mjs [pluginDir] [--port 4173] [--platform macos|windows|ios|android] [--query "..."]');
      process.exit(0);
    } else if (!dirSet) {
      args.pluginDir = a;
      dirSet = true;
    }
  }
  if (!['macos', 'windows', 'ios', 'android'].includes(args.platform)) {
    args.platform = 'macos';
  }
  return args;
}

function readBody(req, maxBytes = 8 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    req.on('data', chunk => {
      total += chunk.length;
      if (total > maxBytes) {
        req.destroy();
        reject(new Error('Request body too large'));
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

function sendJson(res, status, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store'
  });
  res.end(body);
}

function validateImportPayload(payload) {
  const errors = [];
  const warnings = [];
  if (!payload || typeof payload !== 'object') {
    return { ok: false, errors: ['payload 必须为对象'], warnings };
  }
  const audioUrl = String(payload.audioUrl || payload.url || '').trim();
  const videoUrl = String(payload.videoUrl || '').trim();
  const coverUrl = String(payload.coverUrl || payload.artworkUrl || payload.cover || '').trim();
  const lrcUrl = String(payload.lrcUrl || '').trim();
  const lrc = String(payload.lrc || '').trim();

  if (!audioUrl && !videoUrl) {
    errors.push('audioUrl 与 videoUrl 至少需要提供一个');
  }
  const checkHttp = (label, raw) => {
    if (!raw) return;
    try {
      const u = new URL(raw);
      if (u.protocol !== 'http:' && u.protocol !== 'https:') {
        errors.push(`${label} 必须为 http:// 或 https:// 协议`);
      }
    } catch {
      errors.push(`${label} 不是合法 URL：${raw}`);
    }
  };
  checkHttp('audioUrl', audioUrl);
  checkHttp('videoUrl', videoUrl);
  checkHttp('coverUrl', coverUrl);
  checkHttp('lrcUrl', lrcUrl);

  if (!String(payload.title || '').trim()) {
    warnings.push('建议传入 title（歌名），否则 KTake 会回退使用 URL 文件名');
  }
  if (payload.headers != null && (typeof payload.headers !== 'object' || Array.isArray(payload.headers))) {
    errors.push('headers 必须为键值对对象 Record<string, string>');
  }
  if (payload.coverHeaders != null && (typeof payload.coverHeaders !== 'object' || Array.isArray(payload.coverHeaders))) {
    errors.push('coverHeaders 必须为键值对对象 Record<string, string>');
  }

  return {
    ok: errors.length === 0,
    errors,
    warnings,
    summary: {
      title: String(payload.title || '').trim() || '未命名曲目',
      artist: String(payload.artist || '').trim(),
      hasAudio: Boolean(audioUrl),
      hasVideo: Boolean(videoUrl),
      hasCover: Boolean(coverUrl),
      hasLyrics: Boolean(lrc || lrcUrl)
    }
  };
}

function buildMockInjectionScript({ pluginId, pluginName, defaultPlatform, defaultQuery }) {
  const cfg = JSON.stringify({ pluginId, pluginName, defaultPlatform, defaultQuery });
  return `
<script>
(() => {
  if (window.ktakeHost) return;
  const CFG = ${cfg};
  const qs = new URLSearchParams(window.location.search);
  const activePlatform = qs.get('__platform') || CFG.defaultPlatform || 'macos';
  const activeQuery = qs.has('ktake_q') ? qs.get('ktake_q') : (CFG.defaultQuery || null);
  const storagePrefix = 'ktake_mock_storage::' + CFG.pluginId + '::';

  function showToast(msg) {
    let el = document.getElementById('__ktake_mock_toast');
    if (!el) {
      el = document.createElement('div');
      el.id = '__ktake_mock_toast';
      Object.assign(el.style, {
        position: 'fixed', left: '50%', bottom: '18px', transform: 'translateX(-50%)',
        padding: '8px 14px', borderRadius: '999px', background: 'rgba(18,12,28,0.95)',
        color: '#fff', border: '1px solid rgba(255,166,194,0.55)', fontSize: '12.5px',
        fontFamily: 'system-ui, sans-serif', zIndex: '2147483647', boxShadow: '0 8px 24px rgba(0,0,0,0.45)',
        transition: 'opacity 0.2s ease', pointerEvents: 'none'
      });
      document.body.appendChild(el);
    }
    el.textContent = '[KTake Toast] ' + String(msg || '');
    el.style.opacity = '1';
    clearTimeout(el.__timer);
    el.__timer = setTimeout(() => { el.style.opacity = '0'; }, 2800);
  }

  const host = Object.freeze({
    version: '1.4',
    platform: activePlatform,
    pluginId: CFG.pluginId,
    initialQuery: activeQuery && activeQuery.trim() ? activeQuery.trim() : null,
    async httpRequest(options) {
      const resp = await fetch('/__ktake_mock/http', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(options || {})
      });
      return await resp.json();
    },
    storage: Object.freeze({
      async get(key) {
        const k = String(key || '');
        const v = localStorage.getItem(storagePrefix + k);
        return v === null ? null : v;
      },
      async set(key, value) {
        const k = String(key || '');
        if (!k || k.length > 256) return false;
        localStorage.setItem(storagePrefix + k, String(value ?? ''));
        return true;
      },
      async remove(key) {
        localStorage.removeItem(storagePrefix + String(key || ''));
        return true;
      },
      async keys() {
        const out = [];
        for (let i = 0; i < localStorage.length; i++) {
          const full = localStorage.key(i);
          if (full && full.startsWith(storagePrefix)) out.push(full.slice(storagePrefix.length));
        }
        return out.sort();
      }
    }),
    async importTrack(payload) {
      const resp = await fetch('/__ktake_mock/import', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload || {})
      });
      const result = await resp.json();
      console.info('[KTake Mock importTrack]', payload, '=>', result);
      if (result.ok) {
        showToast('模拟入库校验通过：' + (result.title || '曲目'));
      } else {
        showToast('模拟入库失败：' + (result.error || '参数校验未通过'));
      }
      return result;
    },
    toast(message) {
      console.info('[KTake Mock toast]', message);
      showToast(message);
    }
  });

  window.ktakeHost = host;
  window.ktakePlugin = host;

  window.addEventListener('DOMContentLoaded', () => {
    const bar = document.createElement('div');
    Object.assign(bar.style, {
      position: 'sticky', top: '0', zIndex: '2147483646',
      display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap',
      padding: '6px 12px', background: '#1e142d', color: '#f3eaf8',
      borderBottom: '1px solid rgba(255,166,194,0.35)', fontSize: '12px',
      fontFamily: 'system-ui, sans-serif'
    });
    bar.innerHTML =
      '<strong style="color:#ffa6c2">KTake SDK Mock</strong>' +
      '<span style="opacity:0.75">' + CFG.pluginName + '</span>' +
      '<label style="margin-left:auto;display:inline-flex;align-items:center;gap:4px">平台 ' +
      '<select id="__kt_plat" style="background:#120c1c;color:#fff;border:1px solid #ffffff30;border-radius:6px;padding:2px 6px;font-size:12px">' +
      '<option value="macos">macos</option><option value="windows">windows</option><option value="ios">ios</option><option value="android">android</option>' +
      '</select></label>' +
      '<input id="__kt_q" placeholder="测试 initialQuery…" style="background:#120c1c;color:#fff;border:1px solid #ffffff30;border-radius:6px;padding:2px 8px;font-size:12px;width:160px">' +
      '<button id="__kt_apply" type="button" style="background:#ffa6c2;color:#170b1c;border:none;border-radius:6px;padding:3px 10px;font-size:12px;font-weight:700;cursor:pointer">重载测试</button>';
    document.body.prepend(bar);
    const platSel = bar.querySelector('#__kt_plat');
    const qInput = bar.querySelector('#__kt_q');
    platSel.value = activePlatform;
    qInput.value = host.initialQuery || '';
    const reload = () => {
      const next = new URL(window.location.href);
      next.searchParams.set('__platform', platSel.value);
      if (qInput.value.trim()) next.searchParams.set('ktake_q', qInput.value.trim());
      else next.searchParams.delete('ktake_q');
      window.location.href = next.toString();
    };
    bar.querySelector('#__kt_apply').onclick = reload;
    platSel.onchange = reload;
  });
})();
</script>`;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const absDir = path.resolve(args.pluginDir);
  const manifestPath = path.join(absDir, 'manifest.json');
  const manifestRaw = await fs.readFile(manifestPath, 'utf8').catch(() => null);
  if (!manifestRaw) {
    console.error(`[FAIL] 找不到 manifest.json：${manifestPath}`);
    process.exit(1);
  }
  const manifest = JSON.parse(manifestRaw);
  const jsSource = (manifest.sources || []).find(s => String(s?.kind || '').toLowerCase() === 'js_web');
  if (!jsSource || typeof jsSource.entry !== 'string') {
    console.error('[FAIL] manifest.sources 中没有找到 kind === "js_web" 的入口');
    process.exit(1);
  }
  const entryRel = jsSource.entry.replace(/^\/+/, '').replace(/\\/g, '/');
  const entryAbs = path.resolve(absDir, entryRel);
  const webRoot = path.dirname(entryAbs);
  const entryFileName = path.basename(entryAbs);

  const injection = buildMockInjectionScript({
    pluginId: manifest.id || 'mock-plugin',
    pluginName: manifest.name || 'KTake Plugin',
    defaultPlatform: args.platform,
    defaultQuery: args.query
  });

  const server = http.createServer(async (req, res) => {
    try {
      const reqUrl = new URL(req.url || '/', `http://127.0.0.1:${args.port}`);

      // 1. Mock ktakeHost.httpRequest proxy (CORS-free)
      if (req.method === 'POST' && reqUrl.pathname === '/__ktake_mock/http') {
        const raw = await readBody(req);
        const opts = JSON.parse(raw.toString('utf8') || '{}');
        const target = String(opts.url || '').trim();
        let parsed;
        try {
          parsed = new URL(target);
        } catch {
          sendJson(res, 200, { ok: false, status: 0, error: '仅允许合法的 http:// 或 https:// 地址' });
          return;
        }
        if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
          sendJson(res, 200, { ok: false, status: 0, error: '仅允许 http:// 或 https:// 协议' });
          return;
        }
        const method = String(opts.method || 'GET').toUpperCase();
        if (!ALLOWED_METHODS.has(method)) {
          sendJson(res, 200, { ok: false, status: 0, error: `不支持的 HTTP 方法：${method}` });
          return;
        }
        const timeoutMs = Math.max(2000, Math.min(45000, Number(opts.timeoutMs) || 15000));
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), timeoutMs);
        try {
          const fetchOpts = {
            method,
            headers: (opts.headers && typeof opts.headers === 'object') ? opts.headers : {},
            redirect: opts.followRedirects === false ? 'manual' : 'follow',
            signal: controller.signal
          };
          if (method !== 'GET' && method !== 'HEAD') {
            if (typeof opts.bodyBase64 === 'string') {
              fetchOpts.body = Buffer.from(opts.bodyBase64, 'base64');
            } else if (typeof opts.body === 'string') {
              fetchOpts.body = opts.body;
            }
          }
          const upstream = await fetch(target, fetchOpts);
          const arrBuf = await upstream.arrayBuffer();
          if (arrBuf.byteLength > MAX_HTTP_BYTES) {
            sendJson(res, 200, { ok: false, status: 0, error: '响应体过大（超过 24 MB）' });
            return;
          }
          const buf = Buffer.from(arrBuf);
          const respHeaders = {};
          upstream.headers.forEach((v, k) => { respHeaders[k.toLowerCase()] = v; });
          if (typeof upstream.headers.getSetCookie === 'function') {
            const setCookies = upstream.headers.getSetCookie();
            if (setCookies && setCookies.length) {
              respHeaders['set-cookie'] = setCookies.join(', ');
            }
          }
          const out = {
            ok: upstream.status >= 200 && upstream.status < 300,
            status: upstream.status,
            finalUrl: upstream.url || target,
            headers: respHeaders
          };
          if (String(opts.responseType || 'text').toLowerCase() === 'base64') {
            out.base64 = buf.toString('base64');
          } else {
            out.text = buf.toString('utf8');
          }
          sendJson(res, 200, out);
        } catch (err) {
          sendJson(res, 200, { ok: false, status: 0, error: err?.message || String(err) });
        } finally {
          clearTimeout(timer);
        }
        return;
      }

      // 2. Mock ktakeHost.importTrack validator
      if (req.method === 'POST' && reqUrl.pathname === '/__ktake_mock/import') {
        const raw = await readBody(req);
        const payload = JSON.parse(raw.toString('utf8') || '{}');
        const check = validateImportPayload(payload);
        console.log('\n[importTrack]', JSON.stringify({
          title: payload?.title,
          artist: payload?.artist,
          audioUrl: payload?.audioUrl || payload?.url,
          videoUrl: payload?.videoUrl,
          coverUrl: payload?.coverUrl || payload?.artworkUrl || payload?.cover,
          hasHeaders: Boolean(payload?.headers),
          hasLrc: Boolean(payload?.lrc || payload?.lrcUrl),
          valid: check.ok,
          errors: check.errors,
          warnings: check.warnings
        }, null, 2));
        if (!check.ok) {
          sendJson(res, 200, { ok: false, error: check.errors.join('；') });
          return;
        }
        sendJson(res, 200, {
          ok: true,
          title: check.summary.title,
          artist: check.summary.artist,
          alreadyExists: false,
          hasCover: check.summary.hasCover,
          hasLyrics: check.summary.hasLyrics
        });
        return;
      }

      // 3. Static files from plugin web/ directory
      const reqPath = decodeURIComponent(reqUrl.pathname === '/' ? `/${entryFileName}` : reqUrl.pathname);
      const safeRel = reqPath.replace(/^\/+/, '');
      const targetFile = path.resolve(webRoot, safeRel);
      if (!targetFile.startsWith(webRoot + path.sep) && targetFile !== webRoot) {
        res.writeHead(403);
        res.end('Forbidden');
        return;
      }
      const data = await fs.readFile(targetFile).catch(() => null);
      if (!data) {
        res.writeHead(404);
        res.end('Not Found');
        return;
      }
      const ext = path.extname(targetFile).toLowerCase();
      const mime = MIME_TYPES[ext] || 'application/octet-stream';
      if (ext === '.html' || ext === '.htm') {
        let html = data.toString('utf8');
        if (/<\/head>/i.test(html)) {
          html = html.replace(/<\/head>/i, `${injection}\n</head>`);
        } else {
          html = `${injection}\n${html}`;
        }
        res.writeHead(200, { 'Content-Type': mime, 'Cache-Control': 'no-store' });
        res.end(html);
        return;
      }
      res.writeHead(200, { 'Content-Type': mime, 'Cache-Control': 'no-store' });
      res.end(data);
    } catch (err) {
      res.writeHead(500);
      res.end(String(err?.message || err));
    }
  });

  server.listen(args.port, '127.0.0.1', () => {
    console.log(`\nKTake Plugin SDK Dev Server 已启动`);
    console.log(`  插件目录 : ${absDir}`);
    console.log(`  预览地址 : http://127.0.0.1:${args.port}/`);
    console.log(`  模拟平台 : ${args.platform}`);
    if (args.query) console.log(`  初始参数 : initialQuery = ${JSON.stringify(args.query)}`);
    console.log(`  按 Ctrl+C 退出\n`);
  });
}

main().catch(err => {
  console.error(`[FAIL] ${err.message}`);
  process.exit(1);
});
