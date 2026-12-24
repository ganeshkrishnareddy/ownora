// Turns the speech-to-text URL from Settings into a full HTTP endpoint.
// Accepts a host with or without http://, and with or without the /v1 path.

export function normalizeSttUrl(rawUrl) {
  let u = String(rawUrl || '').trim();
  if (!u) return '';
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(u)) u = 'http://' + u;
  return u;
}

export function sttEndpoint(rawUrl) {
  const u = normalizeSttUrl(rawUrl);
  if (!u) throw new Error('Set the local speech-to-text URL in Settings first.');
  let url;
  try {
    url = new URL(u);
  } catch {
    throw new Error('The speech-to-text URL in Settings is not valid. Example: http://127.0.0.1:8000/v1');
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new Error('The speech-to-text URL must start with http:// or https://.');
  }
  let p = url.pathname.replace(/\/+$/, '');
  if (!/\/audio\/transcriptions$/.test(p)) {
    p += /\/v1$/.test(p) ? '/audio/transcriptions' : '/v1/audio/transcriptions';
  }
  url.pathname = p;
  return url.toString();
}
