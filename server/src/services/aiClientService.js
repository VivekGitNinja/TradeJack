/**
 * HTTP client to the Python AI microservice.
 */

function getBaseUrl() {
  const base = process.env.AI_SERVICE_URL;
  if (!base || !String(base).trim()) {
    throw new Error('AI_SERVICE_URL is not configured');
  }
  return String(base).replace(/\/$/, '');
}

async function requestPredict(body) {
  const url = `${getBaseUrl()}/predict`;
  const controller = new AbortController();
  const timeoutMs = Number(process.env.AI_SERVICE_TIMEOUT_MS || 30000);
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
    const text = await res.text();
    if (!res.ok) {
      throw new Error(`AI service responded ${res.status}: ${text.slice(0, 500)}`);
    }
    return JSON.parse(text);
  } finally {
    clearTimeout(timer);
  }
}

module.exports = { requestPredict, getBaseUrl };
