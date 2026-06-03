const { request } = require("../../utils/request");
const { logUserAction } = require("../../utils/debug");

const converterConfigs = [
  {
    // 长度：毫米, 厘米, 米, 千米, 英寸, 英尺, 码, 英里
    units: ["毫米", "厘米", "米", "千米", "英寸", "英尺", "码", "英里"],
    factors: [0.001, 0.01, 1, 1000, 0.0254, 0.3048, 0.9144, 1609.344]
  },
  {
    // 重量：毫克, 克, 千克, 吨, 盎司, 磅
    units: ["毫克", "克", "千克", "吨", "盎司", "磅"],
    factors: [0.000001, 0.001, 1, 1000, 0.028349523125, 0.45359237]
  },
  {
    // 温度：摄氏度(°C), 华氏度(°F), 开尔文(K)
    units: ["摄氏度(°C)", "华氏度(°F)", "开尔文(K)"]
  },
  {
    // 面积：平方毫米, 平方厘米, 平方米, 公顷, 平方千米, 亩, 英亩
    units: ["平方毫米", "平方厘米", "平方米", "公顷", "平方千米", "亩", "英亩"],
    factors: [0.000001, 0.0001, 1, 10000, 1000000, 666.6666667, 4046.8564224]
  },
  {
    // 汇率：CNY(人民币), USD(美元), EUR(欧元), JPY(日元), GBP(英镑), KRW(韩元)
    units: ["CNY(人民币)", "USD(美元)", "EUR(欧元)", "JPY(日元)", "GBP(英镑)", "KRW(韩元)"],
    // 备用汇率以 CNY 为基准，进入汇率换算时会尝试通过后端获取 Frankfurter 参考汇率。
    factors: [1, 7.24, 7.86, 0.046, 9.22, 0.0053]
  },
  {
    // 时区：常用时区（UTC-8太平洋, UTC-5东部, UTC+0伦敦, UTC+1巴黎, UTC+8北京, UTC+9东京, UTC+10悉尼）
    units: ["UTC-8 太平洋", "UTC-5 东部", "UTC+0 伦敦", "UTC+1 巴黎", "UTC+8 北京", "UTC+9 东京", "UTC+10 悉尼"],
    offsets: [-8, -5, 0, 1, 8, 9, 10]
  },
  {
    // 速度：m/s, km/h, mph, 节
    units: ["m/s", "km/h", "mph", "节"],
    factors: [1, 0.2777777778, 0.44704, 0.5144444444]
  },
  {
    // 数据存储：B, KB, MB, GB, TB, PB
    units: ["B", "KB", "MB", "GB", "TB", "PB"],
    factors: [1, 1024, 1048576, 1073741824, 1099511627776, 1125899906842624]
  }
];

Page({
  data: {
    converterTypes: [
      { title: "长度换算", icon: "📏", desc: "米/千米/英里/英尺" },
      { title: "重量换算", icon: "⚖️", desc: "千克/磅/盎司" },
      { title: "温度换算", icon: "🌡️", desc: "摄氏/华氏/开尔文" },
      { title: "面积换算", icon: "📐", desc: "平方米/亩/公顷" },
      { title: "汇率换算", icon: "💱", desc: "CNY/USD/EUR/JPY" },
      { title: "时区换算", icon: "🌍", desc: "全球主要时区" },
      { title: "速度换算", icon: "🚀", desc: "km/h / mph / m/s" },
      { title: "数据存储", icon: "💾", desc: "B/KB/MB/GB/TB" }
    ],
    activeType: 0,
    inputValue: "1",
    fromUnit: 0,
    toUnit: 1,
    result: "",
    currentUnits: converterConfigs[0].units,
    rateStatusText: "使用备用参考汇率",
    exchangeRateLoading: false
  },

  onLoad() {
    this.calculate();
  },

  // 切换类别
  onTypeChange(e) {
    const index = typeof e === 'number' ? e : Number(e.currentTarget.dataset.index);
    const config = converterConfigs[index];
    logUserAction("unit-convert.typeChange", {
      index,
      title: this.data.converterTypes[index] && this.data.converterTypes[index].title
    });

    this.setData({
      activeType: index,
      inputValue: index === 5 ? "" : "1", // 时区不使用固定输入值
      fromUnit: 0,
      toUnit: index === 5 ? 4 : 1, // 时区默认 北京 (index 4)
      result: "",
      currentUnits: config.units
    }, () => {
      this.calculate();
      if (index === 4) {
        this.loadExchangeRates();
      }
    });
  },

  loadExchangeRates() {
    if (this.data.exchangeRateLoading) return;

    this.setData({
      exchangeRateLoading: true,
      rateStatusText: "正在更新参考汇率..."
    });

    request({ url: "/api/rates/latest" })
      .then((data) => {
        if (!this.isValidRatePayload(data)) {
          throw new Error("INVALID_EXCHANGE_RATES");
        }

        converterConfigs[4].factors = data.factors;
        this.setData({
          exchangeRateLoading: false,
          rateStatusText: `参考汇率 ${this.formatRateDate(data.date || data.fetchedAt)} 更新`
        }, () => {
          if (this.data.activeType === 4) {
            this.calculate();
          }
        });
      })
      .catch(() => {
        this.setData({
          exchangeRateLoading: false,
          rateStatusText: "汇率服务暂不可用，使用备用汇率"
        });
        wx.showToast({ title: "汇率更新失败，已使用备用汇率", icon: "none" });
      });
  },

  isValidRatePayload(data) {
    const expectedUnits = converterConfigs[4].units;
    return data &&
      Array.isArray(data.currencies) &&
      Array.isArray(data.factors) &&
      data.factors.length === expectedUnits.length &&
      data.factors.every((item) => Number.isFinite(Number(item)) && Number(item) > 0);
  },

  formatRateDate(value) {
    if (!value) return "最新";
    return String(value).slice(0, 10);
  },

  // 输入值改变
  onInputChange(e) {
    this.setData({
      inputValue: e.detail.value
    }, () => {
      this.calculate();
    });
  },

  // 源单位改变
  onFromUnitChange(e) {
    this.setData({
      fromUnit: Number(e.detail.value)
    }, () => {
      this.calculate();
    });
  },

  // 目标单位改变
  onToUnitChange(e) {
    this.setData({
      toUnit: Number(e.detail.value)
    }, () => {
      this.calculate();
    });
  },

  // 交换单位
  swapUnits() {
    const { fromUnit, toUnit } = this.data;
    logUserAction("unit-convert.swapUnits", {
      activeType: this.data.activeType,
      fromUnit,
      toUnit
    });
    this.setData({
      fromUnit: toUnit,
      toUnit: fromUnit
    }, () => {
      this.calculate();
    });
  },

  // 核心计算函数
  calculate() {
    const { activeType, inputValue, fromUnit, toUnit } = this.data;

    // 时区换算特殊处理
    if (activeType === 5) {
      this.calculateTimezone();
      return;
    }

    const value = Number(inputValue);
    if (inputValue === "" || isNaN(value)) {
      this.setData({ result: "" });
      return;
    }

    let result = 0;
    if (activeType === 2) {
      // 温度换算
      result = this.convertTemperature(value, fromUnit, toUnit);
    } else {
      // 基础换算：长度/重量/面积/汇率/速度/数据存储
      const config = converterConfigs[activeType];
      // 转为基准单位 (如：米)
      const baseValue = value * config.factors[fromUnit];
      // 转为目标单位
      result = baseValue / config.factors[toUnit];
    }

    this.setData({
      result: this.formatNumber(result)
    });
  },

  // 温度换算逻辑
  convertTemperature(value, fromUnit, toUnit) {
    if (fromUnit === toUnit) return value;
    
    let celsius;
    // 先转摄氏度
    if (fromUnit === 0) celsius = value;
    else if (fromUnit === 1) celsius = (value - 32) * 5 / 9;
    else if (fromUnit === 2) celsius = value - 273.15;

    // 转目标
    if (toUnit === 0) return celsius;
    else if (toUnit === 1) return celsius * 9 / 5 + 32;
    else if (toUnit === 2) return celsius + 273.15;
    
    return celsius;
  },

  // 时区换算逻辑
  calculateTimezone() {
    const { fromUnit, toUnit } = this.data;
    const offsets = converterConfigs[5].offsets;
    
    const now = new Date();
    // UTC 时间戳
    const utcTime = now.getTime() + now.getTimezoneOffset() * 60000;
    
    // 计算两个时区的时间
    const sourceTime = new Date(utcTime + offsets[fromUnit] * 3600000);
    const targetTime = new Date(utcTime + offsets[toUnit] * 3600000);
    
    const diff = offsets[toUnit] - offsets[fromUnit];
    const diffText = diff >= 0 ? `+${diff}` : `${diff}`;

    this.setData({
      inputValue: this.formatTime(sourceTime),
      result: `${this.formatTime(targetTime)} (时差 ${diffText}h)`
    });
  },

  formatTime(date) {
    const h = date.getHours().toString().padStart(2, '0');
    const m = date.getMinutes().toString().padStart(2, '0');
    return `${h}:${m}`;
  },

  formatNumber(num) {
    if (isNaN(num)) return "";
    // 最多6位小数，去除末尾0
    return parseFloat(num.toFixed(6)).toString();
  }
});
