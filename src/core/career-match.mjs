// Career-page job matcher. Works with zero API key using plain fetch + HTML parsing,
// or with an optional Firecrawl API key for JavaScript-rendered career sites.

import { analyzeAts } from './ats.mjs';

const JOB_LINK_RE = /<a\b[^>]*href=["']([^"'#]+)["'][^>]*>([\s\S]*?)<\/a>/gi;
const JOB_HINT_RE = /\b(engineer|developer|intern|analyst|scientist|designer|manager|architect|lead|specialist|consultant|associate|sde|swe|frontend|backend|fullstack|full[- ]stack|data|ml|ai|devops|cloud|qa|tester|product|marketing|sales|hr|recruiter|careers?|jobs?|role|opening|position)\b/i;
const SKIP_TEXT_RE = /^(home|about|blog|login|sign in|sign up|privacy|terms|cookies|contact|menu|close|skip|learn more|read more|view all|back|next|prev|apply now|submit)$/i;

function stripTags(html) {
  return String(html || '')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&nbsp;/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function normalizeCareerUrl(raw) {
  const s = String(raw || '').trim();
  if (!s) throw new Error('Enter a company careers page URL first.');
  const withProto = /^[a-z][a-z0-9+.-]*:\/\//i.test(s) ? s : `https://${s}`;
  let u;
  try {
    u = new URL(withProto);
  } catch {
    throw new Error('That URL is not valid. Example: https://company.com/careers');
  }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') {
    throw new Error('Careers URL must start with http:// or https://.');
  }
  return u.toString();
}

export function extractJobsFromHtml(html, baseUrl) {
  const jobs = [];
  const seen = new Set();
  let m;
  JOB_LINK_RE.lastIndex = 0;
  while ((m = JOB_LINK_RE.exec(String(html || ''))) !== null) {
    const hrefRaw = m[1].trim();
    const title = stripTags(m[2]);
    if (!title || title.length < 4 || title.length > 140) continue;
    if (SKIP_TEXT_RE.test(title)) continue;
    let absUrl = '';
    try {
      absUrl = new URL(hrefRaw, baseUrl).toString();
    } catch {
      continue;
    }
    const looksLikeJob = JOB_HINT_RE.test(title) || /\/(jobs?|careers?|openings?|positions?|roles?)\//i.test(absUrl);
    if (!looksLikeJob) continue;
    const key = `${title.toLowerCase()}|${absUrl}`;
    if (seen.has(key)) continue;
    seen.add(key);
    jobs.push({ title, url: absUrl });
    if (jobs.length >= 40) break;
  }
  return jobs;
}

export function extractJobsFromMarkdown(md, baseUrl) {
  const jobs = [];
  const seen = new Set();
  const re = /\[([^\]]{4,140})\]\((https?:\/\/[^)\s]+|\/[^)\s]+)\)/g;
  let m;
  while ((m = re.exec(String(md || ''))) !== null) {
    const title = m[1].trim();
    if (!title || SKIP_TEXT_RE.test(title)) continue;
    let absUrl = '';
    try {
      absUrl = new URL(m[2].trim(), baseUrl).toString();
    } catch {
      continue;
    }
    const looksLikeJob = JOB_HINT_RE.test(title) || /\/(jobs?|careers?|openings?|positions?|roles?)\//i.test(absUrl);
    if (!looksLikeJob) continue;
    const key = `${title.toLowerCase()}|${absUrl}`;
    if (seen.has(key)) continue;
    seen.add(key);
    jobs.push({ title, url: absUrl });
    if (jobs.length >= 40) break;
  }
  return jobs;
}

export async function matchCareerPage({ url, resume = '', firecrawlKey = '', fetchImpl = fetch } = {}) {
  const target = normalizeCareerUrl(url);
  let jobs = [];
  let source = 'direct';

  if (String(firecrawlKey || '').trim()) {
    const res = await fetchImpl('https://api.firecrawl.dev/v1/scrape', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${String(firecrawlKey).trim()}`,
      },
      body: JSON.stringify({ url: target, formats: ['markdown', 'html'] }),
      signal: AbortSignal.timeout(25000),
    });
    if (!res.ok) {
      throw new Error(`Firecrawl request failed (${res.status}). Check your API key or leave it empty for direct fetch.`);
    }
    const json = await res.json();
    const data = json?.data || {};
    jobs = extractJobsFromHtml(data.html || '', target);
    if (!jobs.length) jobs = extractJobsFromMarkdown(data.markdown || '', target);
    source = 'firecrawl';
  } else {
    const res = await fetchImpl(target, {
      headers: { 'user-agent': 'Mozilla/5.0 (Ownora local career matcher)' },
      signal: AbortSignal.timeout(15000),
    });
    if (!res.ok) {
      throw new Error(`Could not load ${target} (HTTP ${res.status}). For JS-heavy sites, add an optional Firecrawl key in Settings.`);
    }
    const html = await res.text();
    jobs = extractJobsFromHtml(html, target);
  }

  const ranked = jobs
    .map((job) => {
      const ats = analyzeAts(resume, `${job.title} ${job.url.replace(/[-/_]/g, ' ')}`);
      return {
        title: job.title,
        url: job.url,
        score: ats.score,
        matched: ats.matched.slice(0, 6),
        missing: ats.missing.slice(0, 6),
      };
    })
    .sort((a, b) => b.score - a.score)
    .slice(0, 15);

  return {
    ok: true,
    url: target,
    source,
    totalFound: jobs.length,
    matches: ranked,
  };
}
