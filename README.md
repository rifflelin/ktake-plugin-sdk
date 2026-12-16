# KTake Plugin SDK（v1.4 · 四端通用零源码开发包）

> 面向外部开发者的独立插件开发包：**无需任何 KTake 源码或原生编译环境**，一份纯前端 HTML/JS `.zip` 插件包即可同时运行在 **macOS / Windows / iOS / Android** 四个平台。

---

## 目录结构

```text
ktake-plugin-sdk/
├── README.md                  # 本开发指南
├── LICENSE                    # MIT 许可（允许自由基于模板开发与分发插件）
├── package.json               # 快捷 npm 脚本（零外部依赖，仅需 Node >= 18）
├── types/
│   └── ktake-host.d.ts        # window.ktakeHost 与 manifest.json 完整 TypeScript 声明
├── starter-template/          # 最小可运行示范插件（复制即可改写）
│   ├── manifest.json
│   └── web/
│       └── index.html
└── tools/
    ├── dev-server.mjs         # 本地浏览器模拟调试器（免打包，自动注入模拟 ktakeHost + CORS 代理）
    └── pack.mjs               # 规范校验 + 一键打包四端通用 .zip 工具
```

---

## 5 分钟快速上手

### 1. 克隆 SDK 并复制模板

```bash
git clone https://github.com/rifflelin/ktake-plugin-sdk.git
cd ktake-plugin-sdk
cp -R starter-template my-plugin
```

编辑 `my-plugin/manifest.json`，修改 `id`、`name`、`version` 与可选 `domains` 白名单。

### 2. 本地浏览器实时调试（无需反复安装进 KTake）

```bash
node tools/dev-server.mjs my-plugin --port 4173
```

在浏览器打开 `http://127.0.0.1:4173/`：
- 自动注入与真机一致的 `window.ktakeHost` 模拟层；
- `httpRequest` 经由本机 Node 真实转发（**无浏览器 CORS 限制**）；
- `storage` 自动持久化到 `localStorage`；
- `importTrack` 自动校验所有字段合法性并在顶部调试栏与控制台输出详细诊断（可选一键探测链接是否可下载）；
- 可在顶部调试栏切换 `macos / windows / ios / android` 与手机屏宽、模拟传入 `initialQuery`。

### 3. 校验并打包为四端通用 `.zip`

```bash
node tools/pack.mjs my-plugin
# 默认输出：dist/<id>-v<version>-universal.zip
```

仅校验不打包：

```bash
node tools/pack.mjs my-plugin --validate-only
```

### 4. 安装到正式版 KTake 真机验收

请先从 [KTake Releases](https://github.com/rifflelin/ktake/releases) 下载安装对应平台的 KTake：

- **macOS / Windows**：将生成的 `.zip` 直接拖入 KTake 窗口，或在「插件管理 → 导入插件 `.zip`」选择安装。
- **iOS / Android**：在「插件管理 → 导入 `.zip` 插件」选择文件，或在「文件 / 微信 / QQ / 隔空投送」中直接将 `.zip` **分享到 KTake**。

---

## 核心理念：为什么不需要知道 KTake 的存储路径？

插件运行在 KTake 提供的隔离 WebView 中，**不需要、也不应直接读写用户文件系统**：

1. 插件负责「搜索、解析、展示 UI、拿到资源直链和请求头」；
2. 用户点击导入时，插件只需调用 `window.ktakeHost.importTrack({ title, artist, audioUrl, videoUrl, coverUrl, headers, lrc })`；
3. **下载、文件命名、归档到用户曲库目录（含外接硬盘/移动沙箱）、去重、视频抽音轨、MV 绑定与舞台挂载**全部由 KTake 宿主自动完成。

---

## `manifest.json` 规范（`ktake-plugin-package/v1`）

```json
{
  "schema": "ktake-plugin-package/v1",
  "id": "my-ktake-plugin",
  "name": "我的示例插件",
  "version": "1.0.0",
  "description": "一句话说明插件用途",
  "sources": [
    {
      "name": "我的示例插件",
      "kind": "js_web",
      "entry": "web/index.html",
      "enabled": true,
      "domains": ["example.com", "*.example.com"]
    }
  ],
  "resolvers": []
}
```

| 字段 | 必填 | 说明 |
|---|---|---|
| `schema` | 是 | 固定 `"ktake-plugin-package/v1"` |
| `id` | 是 | 插件唯一标识，仅限小写字母、数字、`-`、`_` |
| `name` | 是 | 插件展示名称 |
| `version` | 是 | 语义化版本号（如 `"1.0.0"`） |
| `sources[].kind` | 是 | 四端通用纯前端插件固定为 `"js_web"` |
| `sources[].entry` | 是 | 压缩包内相对路径（如 `"web/index.html"`），禁止 `..` 或绝对路径 |
| `sources[].domains` | 否 | 剪贴板自动路由域名白名单（精确域名或 `*.domain.com`；空数组表示不接管剪贴板链接，**禁止写 `"*"`**） |

---

## `window.ktakeHost` API 速查（v1.4）

> 宿主同时暴露 `window.ktakePlugin` 作为向下兼容别名，两者指向同一对象。完整类型定义见 [`types/ktake-host.d.ts`](types/ktake-host.d.ts)。

### 只读属性

| 属性 | 类型 | 说明 |
|---|---|---|
| `ktakeHost.version` | `string` | 当前桥接协议版本（`"1.4"`） |
| `ktakeHost.platform` | `'macos' \| 'windows' \| 'ios' \| 'android'` | 当前运行平台 |
| `ktakeHost.pluginId` | `string` | 宿主分配的插件实例 ID |
| `ktakeHost.initialQuery` | `string \| null` | 用户从搜索入口或剪贴板链接弹窗拉起插件时传入的关键词 / URL |

### 1. `ktakeHost.httpRequest(options)` — 跨端无 CORS 网络请求

```js
const res = await window.ktakeHost.httpRequest({
  url: 'https://api.example.com/search?q=hello',
  method: 'GET',                      // GET / POST / PUT / DELETE / HEAD / PATCH
  headers: {
    'User-Agent': 'MyPlugin/1.0',
    'Referer': 'https://example.com/'
  },
  body: undefined,                    // POST 字符串请求体（可选）
  bodyBase64: undefined,              // POST 二进制请求体 Base64（可选，优先于 body）
  responseType: 'text',               // 'text'（默认）或 'base64'
  timeoutMs: 15000,                   // 2000 ~ 45000 ms
  followRedirects: true
});

if (res.ok) {
  const json = JSON.parse(res.text);
}
```

- 仅允许 `http://` 与 `https://`；
- 单次响应体上限 **24 MB**；
- 返回 `{ ok, status, finalUrl, headers, text?, base64?, error? }`，响应头键名统一小写。

### 2. `ktakeHost.storage` — 插件独立持久化存储

```js
await window.ktakeHost.storage.set('token', 'abc123');
const token = await window.ktakeHost.storage.get('token');   // 'abc123' 或 null
const allKeys = await window.ktakeHost.storage.keys();       // ['token']
await window.ktakeHost.storage.remove('token');
```

- 每个插件拥有独立隔离的 KV 空间，只能存字符串（对象请用 `JSON.stringify` / `JSON.parse`），`key` 长度限制 `1~256`。

### 3. `ktakeHost.importTrack(payload)` — 一键导入音频 / MV / 封面 / 歌词

```js
const result = await window.ktakeHost.importTrack({
  title: '歌曲名',
  artist: '歌手名',
  album: '专辑名',                          // 可选
  audioUrl: 'https://.../song.m4a',        // 音频直链（与 videoUrl 至少提供一个）
  videoUrl: 'https://.../mv.mp4',          // MV 直链（可选；仅传 videoUrl 时 KTake 自动抽音轨并挂 MV）
  coverUrl: 'https://.../cover.jpg',       // 封面图直链（可选，支持 JPG/PNG/WebP/GIF）
  coverHeaders: { Referer: 'https://...' },// 封面图专用请求头（可选）
  format: 'm4a',                           // 可选扩展名提示（不含点）
  headers: { Referer: 'https://...' },     // 下载音视频/歌词所需请求头（可选）
  lrc: '[00:01.00]同步歌词正文',            // 内联 LRC 歌词（可选）
  lrcUrl: 'https://.../lyrics.lrc'         // LRC 歌词直链（可选；两者都缺时 KTake 自动 LRCLIB 匹配）
});

if (result.ok) {
  window.ktakeHost.toast(`已导入：${result.title}`);
}
```

- 返回 `{ ok, title?, artist?, alreadyExists?, hasLyrics?, hasCover?, error? }`。

### 4. `ktakeHost.toast(message)` — 状态栏提示

```js
window.ktakeHost.toast('解析完成');
```

---

## 跨端适配建议（避坑清单）

1. **移动端触控适配**：同一套页面会运行在 360px 宽的手机屏和 900px 宽的桌面弹窗里，务必设置 `<meta name="viewport" content="width=device-width, initial-scale=1">`、使用流式布局，按钮高度不低于 `40px`。
2. **防盗链请求头**：如果音视频或封面需要 `Referer` / `User-Agent` / `Cookie`，必须通过 `importTrack` 的 `headers`（以及 `coverHeaders`）传给 KTake，否则宿主下载会返回 `403`。
3. **无外部 CDN 依赖**：尽量把 CSS / JS 内联或打包在 `web/` 目录内，避免在离线或弱网环境下加载 CDN 失败导致白屏。
4. **合理利用 `initialQuery`**：页面加载完成时检查 `window.ktakeHost?.initialQuery`，若非空则自动填入输入框并触发搜索/解析，可无缝对接 KTake 的剪贴板链接弹窗。
5. **其他后端接入协议**：除 `js_web` 外，KTake 还支持标准 WebDAV、Subsonic/OpenSubsonic 与极简 3 接口 `custom_http`（`GET /v1/health`、`GET /v1/search?q=...`、`GET /v1/resolve?id=...`），可在 KTake「插件管理 → 手动添加」直接配置。
