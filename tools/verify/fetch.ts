/**
 * fetch.ts — fetch a cited URL and reduce it to visible text for the rules
 * and the judge. Pluggable so tests and golden cases never touch the network.
 *
 *   sourceUrl ──▶ Fetcher.get(url) ──▶ PageInfo { status, text }
 *                    │ LiveFetcher: global fetch, timeout, size cap, html→text
 *                    └ FakeFetcher: url → canned PageInfo (tests / golden)
 */

import type { PageInfo } from "./rubric/rules.js";

export interface Fetcher {
  get(url: string): Promise<PageInfo>;
}

export interface LiveFetcherOptions {
  timeoutMs?: number; // default 15s
  maxBytes?: number; // default 2 MB
  userAgent?: string;
  /** Cache by URL within a run so duplicate citations cost one request. */
  cache?: Map<string, PageInfo>;
}

/** Minimal HTML → text: drop script/style/nav-ish blocks, strip tags, decode common entities, collapse whitespace. */
export function htmlToText(html: string): string {
  let s = html;
  s = s.replace(/<!--[\s\S]*?-->/g, " ");
  s = s.replace(/<(script|style|noscript|svg|template)\b[\s\S]*?<\/\1>/gi, " ");
  s = s.replace(/<br\s*\/?>|<\/(p|div|li|tr|h[1-6]|section|article|header|footer|td|th)>/gi, "\n");
  s = s.replace(/<[^>]+>/g, " ");
  s = s
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&#(\d+);/g, (_, d: string) => String.fromCodePoint(Number(d)))
    .replace(/&#x([0-9a-f]+);/gi, (_, h: string) => String.fromCodePoint(parseInt(h, 16)));
  return s.replace(/[ \t\r\f\v]+/g, " ").replace(/\s*\n\s*/g, "\n").trim();
}

export class LiveFetcher implements Fetcher {
  private readonly timeoutMs: number;
  private readonly maxBytes: number;
  private readonly ua: string;
  private readonly cache: Map<string, PageInfo>;
  constructor(o: LiveFetcherOptions = {}) {
    this.timeoutMs = o.timeoutMs ?? 15_000;
    this.maxBytes = o.maxBytes ?? 2_000_000;
    this.ua = o.userAgent ?? "claygent-verify/0.1 (+citation verification; contact via repo)";
    this.cache = o.cache ?? new Map();
  }
  async get(url: string): Promise<PageInfo> {
    const hit = this.cache.get(url);
    if (hit) return hit;
    const info = await this.fetchOnce(url);
    this.cache.set(url, info);
    return info;
  }
  private async fetchOnce(url: string): Promise<PageInfo> {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), this.timeoutMs);
    try {
      const res = await fetch(url, { redirect: "follow", signal: ctrl.signal, headers: { "user-agent": this.ua, accept: "text/html,application/xhtml+xml,text/plain,application/pdf;q=0.5,*/*;q=0.1" } });
      const ct = res.headers.get("content-type") ?? "";
      if (!res.ok) return { status: res.status, text: "" };
      if (/pdf/i.test(ct)) return { status: res.status, text: "", error: "pdf body not extracted" };
      const buf = await res.arrayBuffer();
      const bytes = buf.byteLength > this.maxBytes ? buf.slice(0, this.maxBytes) : buf;
      const raw = new TextDecoder("utf-8", { fatal: false }).decode(bytes);
      const text = /html/i.test(ct) || /^\s*</.test(raw) ? htmlToText(raw) : raw.trim();
      return { status: res.status, text };
    } catch (e) {
      const msg = (e as Error).name === "AbortError" ? `timeout after ${this.timeoutMs}ms` : (e as Error).message;
      return { status: null, text: "", error: msg };
    } finally {
      clearTimeout(timer);
    }
  }
}

export class FakeFetcher implements Fetcher {
  readonly calls: string[] = [];
  constructor(private readonly pages: Record<string, PageInfo>, private readonly fallback: PageInfo = { status: 404, text: "" }) {}
  async get(url: string): Promise<PageInfo> {
    this.calls.push(url);
    return this.pages[url] ?? this.fallback;
  }
}
