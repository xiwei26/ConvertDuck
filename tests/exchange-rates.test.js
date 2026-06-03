const assert = require("assert");

const {
  createExchangeRateService,
  SUPPORTED_CURRENCIES
} = require("../server/src/services/exchangeRates");

async function run() {
  let fetchCount = 0;
  const service = createExchangeRateService({
    ttlMs: 60 * 60 * 1000,
    now: () => 1000,
    fetchRates: async () => {
      fetchCount += 1;
      return {
        base: "CNY",
        date: "2026-06-03",
        rates: {
          USD: 0.138,
          EUR: 0.127,
          JPY: 21.62,
          GBP: 0.108,
          KRW: 188.5
        }
      };
    }
  });

  const first = await service.getLatestRates();
  const second = await service.getLatestRates();

  assert.strictEqual(fetchCount, 1);
  assert.deepStrictEqual(first.currencies, SUPPORTED_CURRENCIES);
  assert.deepStrictEqual(first.factors, [1, 1 / 0.138, 1 / 0.127, 1 / 21.62, 1 / 0.108, 1 / 188.5]);
  assert.strictEqual(first.base, "CNY");
  assert.strictEqual(first.date, "2026-06-03");
  assert.strictEqual(first.source, "Frankfurter");
  assert.strictEqual(first.cached, false);
  assert.strictEqual(second.cached, true);

  const fallbackService = createExchangeRateService({
    now: () => 2000,
    fetchRates: async () => {
      throw new Error("fetch is not available");
    }
  });

  const fallback = await fallbackService.getLatestRates();
  assert.deepStrictEqual(fallback.currencies, SUPPORTED_CURRENCIES);
  assert.strictEqual(fallback.base, "CNY");
  assert.strictEqual(fallback.source, "Fallback");
  assert.strictEqual(fallback.fallback, true);
  assert.strictEqual(fallback.cached, false);
}

run()
  .then(() => {
    console.log("exchange rates ok");
  })
  .catch((error) => {
    console.error(error);
    process.exit(1);
  });
