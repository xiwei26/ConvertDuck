const express = require('express');
const { createExchangeRateService } = require('../services/exchangeRates');

const router = express.Router();
const exchangeRateService = createExchangeRateService();

router.get('/latest', async (req, res, next) => {
  try {
    const data = await exchangeRateService.getLatestRates();
    res.json(data);
  } catch (error) {
    error.status = 502;
    error.message = '汇率服务暂不可用';
    next(error);
  }
});

module.exports = router;
