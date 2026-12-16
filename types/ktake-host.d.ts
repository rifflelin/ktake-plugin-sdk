/**
 * KTake Universal Plugin Host API v1.4 (`window.ktakeHost`)
 *
 * Supported platforms: macOS, Windows, iOS, Android.
 * Drop this file into your plugin project (or reference it via `/// <reference path="..." />`)
 * to get full IDE autocompletion and type-checking with zero KTake source code required.
 */

export type KTakePlatform = 'macos' | 'windows' | 'ios' | 'android';

export type KTakeHttpMethod = 'GET' | 'POST' | 'PUT' | 'DELETE' | 'HEAD' | 'PATCH';

export interface KTakeHttpRequestOptions {
  /** Target URL (must start with `http://` or `https://`). */
  url: string;
  /** HTTP method. Defaults to `'GET'`. */
  method?: KTakeHttpMethod;
  /** Custom request headers (CORS-free, e.g. `Referer`, `User-Agent`, `Cookie`). */
  headers?: Record<string, string>;
  /** UTF-8 string request body (for POST/PUT/PATCH). */
  body?: string;
  /** Base64-encoded binary request body (takes precedence over `body`). */
  bodyBase64?: string;
  /** Response encoding: `'text'` (UTF-8 string, default) or `'base64'` (for binary data). */
  responseType?: 'text' | 'base64';
  /** Timeout in milliseconds (clamped to 2,000 – 45,000 ms; default 15,000 ms). */
  timeoutMs?: number;
  /** Follow HTTP 3xx redirects. Defaults to `true`. */
  followRedirects?: boolean;
}

export interface KTakeHttpResponse {
  /** `true` when HTTP status is in `200..299`. */
  ok: boolean;
  /** HTTP status code, or `0` on network / validation error. */
  status: number;
  /** Final URL after redirects (if any). */
  finalUrl?: string;
  /** Lower-cased response headers. */
  headers?: Record<string, string>;
  /** UTF-8 response body (present when `responseType !== 'base64'`). */
  text?: string;
  /** Base64 response body (present when `responseType === 'base64'`). */
  base64?: string;
  /** Error message when the request fails or exceeds the 24 MB body limit. */
  error?: string;
}

export interface KTakePluginStorage {
  /** Reads a persisted string value isolated to this plugin, or `null` if absent. */
  get(key: string): Promise<string | null>;
  /** Persists a string value (`key` must be 1–256 chars). */
  set(key: string, value: string): Promise<boolean>;
  /** Deletes a persisted key. */
  remove(key: string): Promise<boolean>;
  /** Lists all stored keys in sorted order. */
  keys(): Promise<string[]>;
}

export interface KTakeImportTrackPayload {
  /** Song title shown in KTake's library & stage. */
  title?: string;
  /** Artist / singer name. */
  artist?: string;
  /** Album name (optional). */
  album?: string;
  /**
   * Direct audio stream/file URL (`http://` or `https://`).
   * Provide `audioUrl`, `videoUrl`, or both.
   * When only `videoUrl` is given, KTake extracts the audio track and attaches the MV automatically.
   */
  audioUrl?: string;
  /** Legacy alias for `audioUrl`. */
  url?: string;
  /** Direct MV video stream/file URL (`http://` or `https://`, optional). */
  videoUrl?: string;
  /** Cover image URL (`http://` or `https://`, JPEG/PNG/WebP/GIF, optional). */
  coverUrl?: string;
  /** Alias for `coverUrl`. */
  artworkUrl?: string;
  /** Alias for `coverUrl`. */
  cover?: string;
  /** Optional dedicated HTTP headers used when fetching `coverUrl` (defaults to `headers`). */
  coverHeaders?: Record<string, string>;
  /** Optional format hint without leading dot (e.g. `'mp3'`, `'m4a'`, `'flac'`, `'mp4'`). */
  format?: string;
  /** HTTP headers used by KTake when downloading `audioUrl` / `videoUrl` / `lrcUrl`. */
  headers?: Record<string, string>;
  /** Inline synced LRC lyrics text (optional). */
  lrc?: string;
  /** Direct URL to an `.lrc` lyrics file (optional). If neither `lrc` nor `lrcUrl` is provided, KTake auto-matches via LRCLIB. */
  lrcUrl?: string;
  /** Desktop `local_web` only: absolute path to a local audio file on disk. */
  audioPath?: string;
  /** Desktop `local_web` only: absolute path to a local video file on disk. */
  videoPath?: string;
}

export interface KTakeImportTrackResult {
  ok: boolean;
  title?: string;
  artist?: string;
  alreadyExists?: boolean;
  hasLyrics?: boolean;
  hasCover?: boolean;
  error?: string;
}

export interface KTakeHost {
  /** Host bridge protocol version (currently `'1.4'`). */
  readonly version: string;
  /** Current host OS platform. */
  readonly platform: KTakePlatform;
  /** Unique installation UUID assigned to this plugin instance. */
  readonly pluginId: string;
  /**
   * Optional pre-filled query or clipboard URL passed when the user opens the plugin
   * from search or via clipboard domain matching. `null` when opened normally.
   */
  readonly initialQuery: string | null;
  /** Performs a CORS-free HTTP(S) request through KTake's native network stack (<= 24 MB). */
  httpRequest(options: KTakeHttpRequestOptions): Promise<KTakeHttpResponse>;
  /** Plugin-isolated persistent key-value storage. */
  readonly storage: KTakePluginStorage;
  /**
   * Hands track URLs & metadata over to KTake.
   * KTake handles downloading, file naming, library storage, deduplication, MV pairing, and stage loading.
   */
  importTrack(payload: KTakeImportTrackPayload): Promise<KTakeImportTrackResult>;
  /** Displays a brief status notification in the host UI. */
  toast(message: string): void | Promise<void>;
}

/** `manifest.json` schema for universal `.zip` / `.ktake-plugin` packages. */
export interface KTakePluginManifest {
  schema: 'ktake-plugin-package/v1';
  /** Stable lowercase identifier (letters, digits, `-`, `_`). */
  id: string;
  /** Display name shown in KTake's Plugin Manager. */
  name: string;
  /** Semantic version string, e.g. `'1.0.0'`. */
  version: string;
  /** Short description shown in confirmation & plugin list. */
  description?: string;
  /** Media source / UI plugin entries. */
  sources: KTakePluginSourceManifest[];
  /** Optional legacy resolver entries (keep `[]` for `js_web` plugins). */
  resolvers?: unknown[];
}

export interface KTakePluginSourceManifest {
  name: string;
  kind: 'js_web' | 'local_web' | 'local_cli' | 'custom_http' | 'webdav' | 'subsonic';
  /** Relative path inside the `.zip` archive (e.g. `'web/index.html'` for `js_web`). */
  entry?: string | Record<string, string>;
  enabled?: boolean;
  /**
   * Explicit domain allowlist for clipboard auto-routing (e.g. `['example.com', '*.example.com']`).
   * Wildcard-only `'*'` is ignored by KTake. Leave empty `[]` if not matching clipboard URLs.
   */
  domains?: string[];
  /** Optional base URL for `custom_http` / `webdav` / `subsonic`. */
  baseUrl?: string;
  secret?: string;
}

declare global {
  interface Window {
    /** Primary KTake universal plugin bridge (v1.4). */
    readonly ktakeHost?: KTakeHost;
    /** Compatibility alias pointing to the same object as `window.ktakeHost`. */
    readonly ktakePlugin?: KTakeHost;
  }
}
