const https = require('https');

const SUPPORTED_CURRENCIES = ['CNY', 'USD', 'EUR', 'JPY', 'GBP', 'KRW'];
const QUOTE_CURRENCIES = SUPPORTED_CURRENCIES.filter((currency) => currency !== 'CNY');
const DEFAULT_TTL_MS = 6 * 60 * 60 * 1000;
const DEFAULT_API_URL = 'https://api.frankfurter.dev/v2/rates';
const FALLBACK_FACTORS = [1, 7.24, 7.86, 0.046, 9.22, 0.0053];

function getDefaultConfig() {
  try {
    return require('../config').exchangeRates || {};
  } catch (error) {
    return {};
  }
}

function normalizeFrankfurterRates(payload) {
  if (!payload || payload.base !== 'CNY' || !payload.rates) {
    throw new Error('Invalid exchange rate response');
  }

  const factors = SUPPORTED_CURRENCIES.map((currency) => {
    if (currency === 'CNY') return 1;

    const rate = Number(payload.rates[currency]);
    if (!Number.isFinite(rate) || rate <= 0) {
      throw new Error(`Missing exchange rate for ${currency}`);
    }

    return 1 / rate;
  });

  return {
    base: 'CNY',
    currencies: SUPPORTED_CURRENCIES,
    factors,
    date: payload.date,
    source: 'Frankfurter'
  };
}

function getFallbackRates(currentTime) {
  return {
    base: 'CNY',
    currencies: SUPPORTED_CURRENCIES,
    factors: FALLBACK_FACTORS,
    date: null,
    source: 'Fallback',
    fetchedAt: new Date(currentTime).toISOString(),
    fallback: true
  };
}

function fetchJson(url, timeoutMs) {
  return new Promise((resolve, reject) => {
    const request = https.get(url, (response) => {
      let body = '';

      response.setEncoding('utf8');
      response.on('data', (chunk) => {
        body += chunk;
      });
      response.on('end', () => {
        if (response.statusCode < 200 || response.statusCode >= 300) {
          reject(new Error(`Exchange rate request failed: ${response.statusCode}`));
          return;
        }

        try {
          resolve(JSON.parse(body));
        } catch (error) {
          reject(error);
        }
      });
    });

    request.setTimeout(timeoutMs, () => {
      request.destroy(new Error('Exchange rate request timed out'));
    });
    request.on('error', reject);
  });
}

function createExchangeRateService(options = {}) {
  const defaultConfig = getDefaultConfig();
  const ttlMs = Number(options.ttlMs || defaultConfig.ttlMs || DEFAULT_TTL_MS);
  const apiUrl = options.apiUrl || defaultConfig.apiUrl || DEFAULT_API_URL;
  const now = options.now || Date.now;
  const fetchRates = options.fetchRates || (async () => {
    const url = new URL(apiUrl);
    url.searchParams.set('base', 'CNY');
    url.searchParams.set('quotes', QUOTE_CURRENCIES.join(','));

    return fetchJson(url, 8000);
  });

  let cache = null;

  async function getLatestRates() {
    const currentTime = now();
    if (cache && currentTime - cache.fetchedAt < ttlMs) {
      return {
        ...cache.data,
        cached: true
      };
    }

    try {
      const payload = await fetchRates();
      const data = normalizeFrankfurterRates(payload);
      cache = {
        fetchedAt: currentTime,
        data: {
          ...data,
          fetchedAt: new Date(currentTime).toISOString()
        }
      };

      return {
        ...cache.data,
        cached: false
      };
    } catch (error) {
      if (cache) {
        return {
          ...cache.data,
          cached: true,
          stale: true
        };
      }

      return {
        ...getFallbackRates(currentTime),
        cached: false
      };
    }
  }

  return {
    getLatestRates
  };
}

module.exports = {
  createExchangeRateService,
  normalizeFrankfurterRates,
  SUPPORTED_CURRENCIES
};
