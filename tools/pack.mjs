#!/usr/bin/env node
/**
 * KTake Plugin Validator & Universal .zip Packager (zero external dependencies, Node >= 18).
 *
 * Usage:
 *   node tools/pack.mjs <pluginDir> [--out dist/my-plugin.zip] [--validate-only]
 */

import fs from 'node:fs/promises';
import path from 'node:path';
import zlib from 'node:zlib';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

const MAX_FILES = 512;
const MAX_UNCOMPRESSED_BYTES = 32 * 1024 * 1024;
const IGNORED_NAMES = new Set(['.DS_Store', 'Thumbs.db', '.git', '__MACOSX', 'node_modules']);

// Standard IEEE 802.3 CRC-32 table
const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    }
    table[i] = c >>> 0;
  }
  return table;
})();

function crc32(buf) {
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    crc = CRC_TABLE[(crc ^ buf[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function isSafeRelativePath(rel) {
  if (!rel || typeof rel !== 'string') return false;
  const normalized = rel.replace(/\\/g, '/');
  if (normalized.startsWith('/') || /^[a-zA-Z]:/.test(normalized)) return false;
  const parts = normalized.split('/');
  return parts.every(p => p !== '' && p !== '.' && p !== '..');
}

function buildZipBuffer(files) {
  // files: Array<{ name: string, data: Buffer }>
  const localParts = [];
  const centralParts = [];
  let offset = 0;

  const now = new Date();
  const dosTime = ((now.getHours() & 0x1f) << 11) | ((now.getMinutes() & 0x3f) << 5) | ((now.getSeconds() >> 1) & 0x1f);
  const dosDate = (((Math.max(1980, now.getFullYear()) - 1980) & 0x7f) << 9) | (((now.getMonth() + 1) & 0x0f) << 5) | (now.getDate() & 0x1f);

  for (const file of files) {
    const nameBuf = Buffer.from(file.name, 'utf8');
    const raw = file.data;
    const checksum = crc32(raw);
    const deflated = zlib.deflateRawSync(raw, { level: 9 });
    const useDeflate = deflated.length < raw.length;
    const method = useDeflate ? 8 : 0;
    const payload = useDeflate ? deflated : raw;

    // Local file header (30 bytes + name)
    const lfh = Buffer.alloc(30);
    lfh.writeUInt32LE(0x04034b50, 0);
    lfh.writeUInt16LE(20, 4);             // version needed: 2.0
    lfh.writeUInt16LE(0x0800, 6);         // UTF-8 filename flag
    lfh.writeUInt16LE(method, 8);
    lfh.writeUInt16LE(dosTime, 10);
    lfh.writeUInt16LE(dosDate, 12);
    lfh.writeUInt32LE(checksum, 14);
    lfh.writeUInt32LE(payload.length, 18);
    lfh.writeUInt32LE(raw.length, 22);
    lfh.writeUInt16LE(nameBuf.length, 26);
    lfh.writeUInt16LE(0, 28);
    localParts.push(lfh, nameBuf, payload);

    // Central directory header (46 bytes + name)
    const cdh = Buffer.alloc(46);
    cdh.writeUInt32LE(0x02014b50, 0);
    cdh.writeUInt16LE(0x0314, 4);         // version made by: Unix 2.0
    cdh.writeUInt16LE(20, 6);             // version needed: 2.0
    cdh.writeUInt16LE(0x0800, 8);         // UTF-8 filename flag
    cdh.writeUInt16LE(method, 10);
    cdh.writeUInt16LE(dosTime, 12);
    cdh.writeUInt16LE(dosDate, 14);
    cdh.writeUInt32LE(checksum, 16);
    cdh.writeUInt32LE(payload.length, 20);
    cdh.writeUInt32LE(raw.length, 24);
    cdh.writeUInt16LE(nameBuf.length, 28);
    cdh.writeUInt16LE(0, 30);
    cdh.writeUInt16LE(0, 32);
    cdh.writeUInt16LE(0, 34);
    cdh.writeUInt16LE(0, 36);
    cdh.writeUInt32LE((0o100644 << 16) >>> 0, 38);
    cdh.writeUInt32LE(offset, 42);
    centralParts.push(cdh, nameBuf);

    offset += lfh.length + nameBuf.length + payload.length;
  }

  const centralSize = centralParts.reduce((s, b) => s + b.length, 0);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(files.length, 8);
  eocd.writeUInt16LE(files.length, 10);
  eocd.writeUInt32LE(centralSize, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  return Buffer.concat([...localParts, ...centralParts, eocd]);
}

async function collectFiles(rootDir, relPrefix = '') {
  const results = [];
  const entries = await fs.readdir(rootDir, { withFileTypes: true });
  entries.sort((a, b) => a.name.localeCompare(b.name));
  for (const ent of entries) {
    if (IGNORED_NAMES.has(ent.name) || ent.name.startsWith('._')) continue;
    const full = path.join(rootDir, ent.name);
    const rel = relPrefix ? `${relPrefix}/${ent.name}` : ent.name;
    if (ent.isSymbolicLink()) {
      throw new Error(`不允许包含符号链接：${rel}`);
    }
    if (ent.isDirectory()) {
      results.push(...(await collectFiles(full, rel)));
    } else if (ent.isFile()) {
      const data = await fs.readFile(full);
      results.push({ name: rel, fullPath: full, data });
    }
  }
  return results;
}

export async function validatePluginDir(pluginDir) {
  const absDir = path.resolve(pluginDir);
  const stat = await fs.stat(absDir).catch(() => null);
  if (!stat || !stat.isDirectory()) {
    throw new Error(`插件目录不存在：${absDir}`);
  }

  const manifestPath = path.join(absDir, 'manifest.json');
  const manifestRaw = await fs.readFile(manifestPath, 'utf8').catch(() => null);
  if (manifestRaw == null) {
    throw new Error(`缺少 manifest.json：${manifestPath}`);
  }

  let manifest;
  try {
    manifest = JSON.parse(manifestRaw);
  } catch (err) {
    throw new Error(`manifest.json 不是合法 JSON：${err.message}`);
  }

  const errors = [];
  const warnings = [];

  if (manifest.schema !== 'ktake-plugin-package/v1') {
    errors.push(`manifest.schema 必须为 "ktake-plugin-package/v1"（当前：${JSON.stringify(manifest.schema)}）`);
  }
  if (!manifest.id || typeof manifest.id !== 'string' || !/^[a-z0-9][a-z0-9._-]{0,63}$/.test(manifest.id)) {
    errors.push('manifest.id 必须为小写字母/数字开头的合法标识（支持 a-z、0-9、-、_、.，长度 <= 64）');
  }
  if (!manifest.name || typeof manifest.name !== 'string' || !manifest.name.trim()) {
    errors.push('manifest.name 不能为空');
  }
  if (!manifest.version || typeof manifest.version !== 'string' || !manifest.version.trim()) {
    warnings.push('建议填写 manifest.version（例如 "1.0.0"）');
  }

  const files = await collectFiles(absDir);
  if (files.length > MAX_FILES) {
    errors.push(`文件数量超过限制（${files.length} > ${MAX_FILES}）`);
  }
  let totalBytes = 0;
  const fileSet = new Set();
  for (const f of files) {
    if (!isSafeRelativePath(f.name)) {
      errors.push(`存在不安全路径：${f.name}`);
    }
    fileSet.add(f.name);
    totalBytes += f.data.length;
  }
  if (totalBytes > MAX_UNCOMPRESSED_BYTES) {
    errors.push(`未压缩体积超过 32 MB 上限（当前 ${(totalBytes / (1024 * 1024)).toFixed(2)} MB）`);
  }

  if (!Array.isArray(manifest.sources) || manifest.sources.length === 0) {
    errors.push('manifest.sources 必须至少包含一个插件条目');
  } else {
    for (let i = 0; i < manifest.sources.length; i++) {
      const s = manifest.sources[i];
      const prefix = `sources[${i}]`;
      if (!s || typeof s !== 'object') {
        errors.push(`${prefix} 必须为对象`);
        continue;
      }
      const kind = String(s.kind || '').toLowerCase();
      if (!['js_web', 'local_web', 'local_cli', 'custom_http', 'webdav', 'subsonic'].includes(kind)) {
        errors.push(`${prefix}.kind 不支持：${JSON.stringify(s.kind)}`);
        continue;
      }
      if (kind === 'js_web') {
        if (typeof s.entry !== 'string' || !isSafeRelativePath(s.entry)) {
          errors.push(`${prefix}.entry 必须为安全相对路径（如 "web/index.html"）`);
        } else {
          const clean = s.entry.replace(/^\/+/, '').replace(/\\/g, '/');
          if (!fileSet.has(clean)) {
            errors.push(`${prefix}.entry 指向的文件不存在：${clean}`);
          }
        }
      }
      if (Array.isArray(s.domains)) {
        for (const d of s.domains) {
          const raw = String(d || '').trim().toLowerCase();
          if (!raw) continue;
          if (raw === '*' || raw === '*.*') {
            errors.push(`${prefix}.domains 禁止使用全局通配符 "${raw}"（KTake 会拒绝通配匹配）`);
          } else if (raw.includes('://') || raw.includes('/')) {
            errors.push(`${prefix}.domains 只能填主机名（如 "example.com" 或 "*.example.com"），不要带协议或路径："${raw}"`);
          }
        }
      }
    }
  }

  // Syntax-check any standalone .js / .mjs files in the plugin
  for (const f of files) {
    if (/\.(?:m?js|cjs)$/i.test(f.name)) {
      try {
        await execFileAsync(process.execPath, ['--check', f.fullPath]);
      } catch (err) {
        errors.push(`JS 语法错误（${f.name}）：${(err.stderr || err.message || '').trim()}`);
      }
    }
  }

  return { absDir, manifest, files, totalBytes, errors, warnings };
}

function parseArgs(argv) {
  const args = { pluginDir: '', out: '', validateOnly: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--validate-only') args.validateOnly = true;
    else if (a === '--out' && argv[i + 1]) args.out = argv[++i];
    else if (a === '-h' || a === '--help') {
      console.log('用法: node tools/pack.mjs <pluginDir> [--out dist/plugin.zip] [--validate-only]');
      process.exit(0);
    } else if (!args.pluginDir) {
      args.pluginDir = a;
    }
  }
  return args;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (!args.pluginDir) {
    console.error('请指定插件目录，例如：node tools/pack.mjs starter-template');
    process.exit(2);
  }

  const report = await validatePluginDir(args.pluginDir);
  for (const w of report.warnings) console.warn(`[WARN] ${w}`);
  if (report.errors.length > 0) {
    for (const e of report.errors) console.error(`[ERROR] ${e}`);
    process.exit(1);
  }

  const ver = report.manifest.version ? `-v${report.manifest.version}` : '';
  console.log(
    `[OK] 校验通过：${report.manifest.name} (${report.manifest.id}${ver})，` +
    `共 ${report.files.length} 个文件（${(report.totalBytes / 1024).toFixed(1)} KB）`
  );

  if (args.validateOnly) return;

  const outPath = path.resolve(
    args.out || path.join('dist', `${report.manifest.id}${ver}-universal.zip`)
  );
  await fs.mkdir(path.dirname(outPath), { recursive: true });
  const zipBuf = buildZipBuffer(report.files);
  await fs.writeFile(outPath, zipBuf);
  console.log(`[PACKED] 已生成四端通用插件包：${outPath} (${(zipBuf.length / 1024).toFixed(1)} KB)`);
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main().catch(err => {
    console.error(`[FAIL] ${err.message}`);
    process.exit(1);
  });
}
