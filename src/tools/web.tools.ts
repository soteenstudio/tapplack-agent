/*
 * Copyright 2025-2026 SoTeen Studio
 *
 * Licensed under the Apache License, Version 2.0 (the "License")
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 * http://www.apache.org/licenses/LICENSE-2.0
 */

/**
 * Web tools for real-time information retrieval.
 *
 * Both tools require `allowNetworkTools` to be enabled (default `true` since
 * v1.0.x). They use Node's built-in `fetch` (available in Node >= 18) so no
 * extra HTTP dependency is needed.
 *
 * `web_search` queries DuckDuckGo's HTML endpoint — no API key required, but
 * results depend on DuckDuckGo being reachable and not rate-limiting.
 * `web_fetch` fetches a URL and strips HTML to plain text.
 */

import type { Tool, ToolContext, ToolResult } from '../types.js';

const DEFAULT_MAX_RESULTS = 5;
const MAX_MAX_RESULTS = 10;
const DEFAULT_MAX_CHARS = 8000;
const MAX_MAX_CHARS = 50_000;
const REQUEST_TIMEOUT_MS = 20_000;
const USER_AGENT =
  'Mozilla/5.0 (compatible; TapplackAgent/1.0; +https://tapplack-agent.local)';

function ok(name: string, toolCallId: string, content: string): ToolResult {
  return { toolCallId, name, ok: true, content };
}

function fail(name: string, toolCallId: string, content: string): ToolResult {
  return { toolCallId, name, ok: false, content };
}

/** Basic SSRF protection: block private / loopback addresses. */
function isBlockedUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    const protocol = parsed.protocol;
    if (protocol !== 'http:' && protocol !== 'https:') {
      return true;
    }
    const host = parsed.hostname.toLowerCase();
    if (host === 'localhost' || host === '127.0.0.1' || host === '::1') {
      return true;
    }
    if (
      host.endsWith('.local') ||
      host.endsWith('.internal') ||
      host.endsWith('.invalid')
    ) {
      return true;
    }
    // Block private IP ranges (RFC 1918 + link-local).
    const privateRe =
      /^(10\.)|^(172\.(1[6-9]|2[0-9]|3[0-1])\.)|^(192\.168\.)|^(169\.254\.)/;
    if (privateRe.test(host)) return true;
    return false;
  } catch {
    return true;
  }
}

/** Fetch with a timeout, returning text or throwing. */
async function fetchText(url: string, signal: AbortSignal): Promise<string> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  if (signal) {
    signal.addEventListener('abort', () => controller.abort(), { once: true });
  }
  try {
    const response = await fetch(url, {
      headers: { 'User-Agent': USER_AGENT },
      signal: controller.signal,
    });
    if (!response.ok) {
      throw new Error(`HTTP ${response.status} ${response.statusText}`);
    }
    return response.text();
  } finally {
    clearTimeout(timeout);
  }
}

/** Strip HTML tags and entities to plain text, collapsing whitespace. */
function stripHtml(html: string): string {
  let text = html
    // Remove script and style blocks entirely.
    .replace(/<script\b[^<]*(?:(?!<\/script>)<[^<]*)*<\/script>/gi, ' ')
    .replace(/<style\b[^<]*(?:(?!<\/style>)<[^<]*)*<\/style>/gi, ' ')
    // Replace block-level tags with newlines so structure is preserved.
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/p>|<\/div>|<\/h[1-6]>|<\/li>|<\/tr>|<\/section>|<\/article>/gi, '\n')
    // Remove all remaining tags.
    .replace(/<[^>]*>/g, ' ')
    // Decode common HTML entities.
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&apos;/gi, "'")
    .replace(/&nbsp;/gi, ' ')
    .replace(/&#(\d+);/g, (_m, code) => String.fromCodePoint(Number(code)))
    .replace(/&#x([0-9a-fA-F]+);/g, (_m, hex) =>
      String.fromCodePoint(parseInt(hex, 16))
    );
  // Collapse whitespace but keep intentional newlines.
  text = text.replace(/[ \t]+/g, ' ').replace(/\n\s*/g, '\n');
  return text.trim();
}

/** Parse DuckDuckGo HTML results into a readable list. */
function parseDuckDuckGoResults(html: string, maxResults: number): string {
  const results: string[] = [];
  // Each result is wrapped in a <div class="result"> ... </div> block.
  const resultBlocks = html.match(/<div class="result[\s\S]*?<\/div>\s*<\/div>/g) ?? [];
  for (const block of resultBlocks) {
    if (results.length >= maxResults) break;
    const titleMatch = block.match(/class="result__a"[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/i);
    const snippetMatch = block.match(/class="result__snippet"[^>]*>([\s\S]*?)<\/div>/i);
    if (!titleMatch) continue;
    const hrefRaw = titleMatch[1];
    let href = hrefRaw ?? '';
    // DuckDuckGo redirects through /l/?kh=...&uddg=actual_url ; extract uddg if present.
    const uddgMatch = href.match(/uddg=([^&]+)/);
    if (uddgMatch?.[1]) {
      try {
        href = decodeURIComponent(uddgMatch[1]);
      } catch {
        // keep original
      }
    }
    const titleRaw = titleMatch[2];
    let title = (titleRaw ?? '').replace(/<[^>]*>/g, '').trim();
    const snippetRaw = snippetMatch?.[1] ?? '';
    let snippet = snippetRaw.replace(/<[^>]*>/g, '').trim();
    snippet = snippet.replace(/\s+/g, ' ').slice(0, 300);
    if (!title && !snippet) continue;
    results.push(
      `- ${title}${href ? ` (${href})` : ''}\n  ${snippet}`.trim(),
    );
  }
  if (results.length === 0) {
    return 'No web results found.';
  }
  return results.join('\n\n');
}

/**
 * web_search — search the web via DuckDuckGo HTML endpoint. No API key needed.
 */
export function createWebSearchTool(allowNetwork: boolean): Tool {
  return {
    definition: {
      name: 'web_search',
      description:
        'Search the web for real-time information the model does not know. ' +
        'Returns a list of results with titles, URLs, and short snippets. ' +
        'Use this when you need current facts, news, docs, or anything not in your training data.',
      parameters: {
        type: 'object',
        properties: {
          query: {
            type: 'string',
            description: 'Search query, e.g. "React 19 new features"',
          },
          num_results: {
            type: 'integer',
            description: `Number of results to return (default ${DEFAULT_MAX_RESULTS}, max ${MAX_MAX_RESULTS})`,
            minimum: 1,
            maximum: MAX_MAX_RESULTS,
          },
        },
        required: ['query'],
        additionalProperties: false,
      },
    },
    async execute(args, ctx: ToolContext): Promise<ToolResult> {
      const toolCallId = 'web_search';
      if (!allowNetwork) {
        return fail(
          'web_search',
          toolCallId,
          'Web search is disabled. Set ALLOW_NETWORK_TOOLS=1 to enable network tools.',
        );
      }
      const query = typeof args['query'] === 'string' ? args['query'].trim() : '';
      if (!query) {
        return fail('web_search', toolCallId, 'Missing required argument "query"');
      }
      const numResults = Math.min(
        Math.max(Number(args['num_results']) || DEFAULT_MAX_RESULTS, 1),
        MAX_MAX_RESULTS,
      );

      const url = `https://html.duckduckgo.com/html/?q=${encodeURIComponent(query)}`;
      let html: string;
      try {
        html = await fetchText(url, ctx.signal);
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        return fail('web_search', toolCallId, `Search failed: ${message}`);
      }

      const results = parseDuckDuckGoResults(html, numResults);
      return ok('web_search', toolCallId, results);
    },
  };
}

/**
 * web_fetch — fetch a URL and return its visible text content (HTML stripped).
 */
export function createWebFetchTool(allowNetwork: boolean): Tool {
  return {
    definition: {
      name: 'web_fetch',
      description:
        'Fetch a URL and return its main text content with HTML stripped. ' +
        'Use this to read documentation, articles, or pages found via web_search.',
      parameters: {
        type: 'object',
        properties: {
          url: {
            type: 'string',
            description: 'URL to fetch, e.g. "https://example.com/docs"',
          },
          max_chars: {
            type: 'integer',
            description: `Maximum characters to return (default ${DEFAULT_MAX_CHARS}, max ${MAX_MAX_CHARS})`,
            minimum: 100,
            maximum: MAX_MAX_CHARS,
          },
        },
        required: ['url'],
        additionalProperties: false,
      },
    },
    async execute(args, ctx: ToolContext): Promise<ToolResult> {
      const toolCallId = 'web_fetch';
      if (!allowNetwork) {
        return fail(
          'web_fetch',
          toolCallId,
          'Web fetch is disabled. Set ALLOW_NETWORK_TOOLS=1 to enable network tools.',
        );
      }
      const url = typeof args['url'] === 'string' ? args['url'].trim() : '';
      if (!url) {
        return fail('web_fetch', toolCallId, 'Missing required argument "url"');
      }
      if (isBlockedUrl(url)) {
        return fail(
          'web_fetch',
          toolCallId,
          `URL blocked for safety: "${url}". Only public http/https URLs are allowed.`,
        );
      }
      const maxChars = Math.min(
        Math.max(Number(args['max_chars']) || DEFAULT_MAX_CHARS, 100),
        MAX_MAX_CHARS,
      );

      let html: string;
      try {
        html = await fetchText(url, ctx.signal);
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        return fail('web_fetch', toolCallId, `Fetch failed: ${message}`);
      }

      const text = stripHtml(html);
      const truncated =
        text.length > maxChars
          ? `${text.slice(0, maxChars)}\n\n[… ${text.length - maxChars} characters truncated …]`
          : text;
      return ok('web_fetch', toolCallId, truncated || '(no readable text found)');
    },
  };
}
