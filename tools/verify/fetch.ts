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

/**
 * Hosts a verifier must never fetch: loopback, link-local (incl. cloud metadata),
 * RFC-1918 / ULA private ranges, and local-only names. Cited sources are public
 * web pages; anything else is a misconfiguration or an attack on the runner.
 * (DNS rebinding is not defended here — run the live fetcher from a box with
 * nothing private on its network if that matters to you.)
 */
export function isBlockedHost(hostname: string): boolean {
  const h = hostname.toLowerCase().replace(/\.$/, "");
  if (h === "localhost" || h.endsWith(".localhost") || h.endsWith(".local") || h.endsWith(".internal") || h === "metadata.google.internal") return true;
  const v4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(h);
  if (v4) {
    const [a, b] = [Number(v4[1]), Number(v4[2])];
    if (a === 0 || a === 10 || a === 127 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || a >= 224) return true;
    return false;
  }
  const v6 = h.replace(/^\[|\]$/g, "");
  if (v6.includes(":")) {
    if (v6 === "::1" || v6 === "::" || /^fe[89ab]/i.test(v6) || /^f[cd]/i.test(v6) || v6.startsWith("::ffff:")) return true;
  }
  return false;
}

export class LiveFetcher implements Fetcher {
  private readonly timeoutMs: number;
  private readonly maxBytes: number;
  private readonly ua: string;
  private readonly cache: Map<string, PageInfo>;
  constructor(o: LiveFetcherOptions = {}) {
    this.timeoutMs = o.timeoutMs ?? 15_000;
    this.maxBytes = o.maxBytes ?? 2_000_000;
    // Some official sites (e.g. mayor.lacity.gov, verified 2026-08-22) return 403 to non-browser
    // user-agents, which would read as a dead URL (V05). Default to a standard browser UA; the
    // fetcher is read-only, polite (one request per URL per run, cached), and public pages only.
    this.ua = o.userAgent ?? process.env["VERIFY_USER_AGENT"] ?? "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0 Safari/537.36 claygent-verify/0.1";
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
    let parsed: URL;
    try {
      parsed = new URL(url);
    } catch {
      return { status: null, text: "", error: "malformed url" };
    }
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return { status: null, text: "", error: "non-http(s) url" };
    if (isBlockedHost(parsed.hostname)) return { status: null, text: "", error: "blocked host (private/loopback/metadata)" };
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), this.timeoutMs);
    try {
      // Follow redirects manually so every hop is checked against the blocklist.
      let current = parsed;
      let res: Response | null = null;
      for (let hop = 0; hop < 5; hop++) {
        res = await fetch(current, { redirect: "manual", signal: ctrl.signal, headers: { "user-agent": this.ua, accept: "text/html,application/xhtml+xml,text/plain;q=0.8,*/*;q=0.1" } });
        if (res.status >= 300 && res.status < 400) {
          const loc = res.headers.get("location");
          if (!loc) break;
          const next = new URL(loc, current);
          if ((next.protocol !== "http:" && next.protocol !== "https:") || isBlockedHost(next.hostname)) return { status: null, text: "", error: "redirect to blocked host" };
          current = next;
          continue;
        }
        break;
      }
      if (!res) return { status: null, text: "", error: "no response" };
      const ct = res.headers.get("content-type") ?? "";
      if (!res.ok) return { status: res.status, text: "" };
      if (/pdf/i.test(ct)) return { status: res.status, text: "", error: "pdf not supported: page rules cannot run on this citation" };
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
