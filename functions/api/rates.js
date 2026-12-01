const COINS = Object.freeze({
  USDT: 'tether',
  BTC: 'bitcoin',
  ETH: 'ethereum',
  BNB: 'binancecoin',
  SOL: 'solana',
});

// Последний известный набор курса нужен только как аварийный ответ.
// Он не заменяет обновление через CoinGecko.
const FALLBACK_RATES = Object.freeze({
  USDT: 1.0006504227748036,
  BTC: 0.000016566165264064674,
  ETH: 0.0005950468301855357,
  BNB: 0.001796138302649304,
  SOL: 0.013886960144424384,
});

const CACHE_SECONDS = 60;
const CACHE_KEY = 'https://asian-cartel.internal/api/rates';

function json(data, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': status === 200 ? `public, max-age=${CACHE_SECONDS}` : 'no-store',
      'x-content-type-options': 'nosniff',
      ...extraHeaders,
    },
  });
}

function fallback() {
  return {
    rates: FALLBACK_RATES,
    updatedAt: new Date().toISOString(),
    source: 'built-in-fallback',
    stale: true,
  };
}

async function fetchRates() {
  const ids = Object.values(COINS).join(',');
  const url = `https://api.coingecko.com/api/v3/simple/price?ids=${ids}&vs_currencies=usd`;
  const response = await fetch(url, {
    headers: { accept: 'application/json' },
    cf: { cacheTtl: CACHE_SECONDS, cacheEverything: true },
  });

  if (!response.ok) throw new Error(`CoinGecko returned ${response.status}`);
  const data = await response.json();
  const rates = Object.fromEntries(
    Object.entries(COINS).map(([symbol, id]) => [symbol, 1 / Number(data[id]?.usd)]),
  );

  if (Object.values(rates).some((value) => !Number.isFinite(value) || value <= 0)) {
    throw new Error('CoinGecko returned incomplete rates');
  }

  return { rates, updatedAt: new Date().toISOString(), source: 'coingecko' };
}

async function getRatesResponse({ request, waitUntil }) {
  const cache = caches.default;
  const cacheRequest = new Request(CACHE_KEY);
  const cached = await cache.match(cacheRequest);
  if (cached) return cached;

  let payload;
  try {
    payload = await fetchRates();
  } catch {
    payload = fallback();
  }

  const origin = request.headers.get('Origin');
  const response = json(payload, 200, origin ? { vary: 'Origin' } : {});
  // Запись в кэш не должна задерживать ответ клиенту.
  if (typeof waitUntil === 'function') waitUntil(cache.put(cacheRequest, response.clone()));
  else await cache.put(cacheRequest, response.clone());
  return response;
}

export function onRequest(context) {
  if (context.request.method === 'GET') return getRatesResponse(context);
  return json({ error: 'Method Not Allowed' }, 405, { allow: 'GET' });
}
