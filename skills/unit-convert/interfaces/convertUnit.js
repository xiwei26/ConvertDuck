/**
 * 单位换算原子接口
 *
 * 此文件运行在微信小程序 AI 的独立 JS 环境中，
 * 仅使用纯 JS 计算，不依赖 DOM、Canvas 或其他浏览器 API。
 */

// ============================================================
// 数据定义（与 mcp.json 中的 supportedUnits 保持一致）
// ============================================================

const CONVERTER_CONFIGS = {
  length: {
    label: "长度",
    units: ["毫米", "厘米", "米", "千米", "英寸", "英尺", "码", "英里"],
    keys: ["mm", "cm", "m", "km", "inch", "foot", "yard", "mile"],
    factors: [0.001, 0.01, 1, 1000, 0.0254, 0.3048, 0.9144, 1609.344]
  },
  weight: {
    label: "重量",
    units: ["毫克", "克", "千克", "吨", "盎司", "磅"],
    keys: ["mg", "g", "kg", "t", "oz", "lb"],
    factors: [0.000001, 0.001, 1, 1000, 0.028349523125, 0.45359237]
  },
  temperature: {
    label: "温度",
    units: ["摄氏度(°C)", "华氏度(°F)", "开尔文(K)"],
    keys: ["celsius", "fahrenheit", "kelvin"]
  },
  area: {
    label: "面积",
    units: ["平方毫米", "平方厘米", "平方米", "公顷", "平方千米", "亩", "英亩"],
    keys: ["mm2", "cm2", "m2", "ha", "km2", "mu", "acre"],
    factors: [0.000001, 0.0001, 1, 10000, 1000000, 666.6666667, 4046.8564224]
  },
  currency: {
    label: "汇率",
    units: ["人民币(CNY)", "美元(USD)", "欧元(EUR)", "日元(JPY)", "英镑(GBP)", "韩元(KRW)"],
    keys: ["CNY", "USD", "EUR", "JPY", "GBP", "KRW"],
    // 备用汇率（以 CNY 为基准），实际应优先从后端获取
    factors: [1, 7.24, 7.86, 0.046, 9.22, 0.0053]
  },
  timezone: {
    label: "时区",
    units: ["太平洋(UTC-8)", "东部(UTC-5)", "伦敦(UTC+0)", "巴黎(UTC+1)", "北京(UTC+8)", "东京(UTC+9)", "悉尼(UTC+10)"],
    keys: ["UTC-8", "UTC-5", "UTC+0", "UTC+1", "UTC+8", "UTC+9", "UTC+10"],
    offsets: [-8, -5, 0, 1, 8, 9, 10]
  },
  speed: {
    label: "速度",
    units: ["m/s", "km/h", "mph", "节"],
    keys: ["ms", "kmh", "mph", "knot"],
    factors: [1, 0.2777777778, 0.44704, 0.5144444444]
  },
  data: {
    label: "数据存储",
    units: ["B", "KB", "MB", "GB", "TB", "PB"],
    keys: ["B", "KB", "MB", "GB", "TB", "PB"],
    factors: [1, 1024, 1048576, 1073741824, 1099511627776, 1125899906842624]
  }
};

// ============================================================
// 工具函数
// ============================================================

function formatNumber(num) {
  if (num == null || isNaN(num)) return "";
  return parseFloat(Number(num).toFixed(6)).toString();
}

function formatTime(date) {
  const h = date.getHours().toString().padStart(2, "0");
  const m = date.getMinutes().toString().padStart(2, "0");
  return `${h}:${m}`;
}

// ============================================================
// 核心换算逻辑
// ============================================================

/**
 * 线性换算（长度、重量、面积、速度、数据存储）
 */
function linearConvert(config, value, fromIdx, toIdx) {
  const baseValue = value * config.factors[fromIdx];
  const result = baseValue / config.factors[toIdx];
  return result;
}

/**
 * 温度换算
 * index: 0=摄氏度, 1=华氏度, 2=开尔文
 */
function convertTemperature(value, fromIdx, toIdx) {
  if (fromIdx === toIdx) return value;

  let celsius;
  if (fromIdx === 0) celsius = value;
  else if (fromIdx === 1) celsius = (value - 32) * 5 / 9;
  else if (fromIdx === 2) celsius = value - 273.15;

  if (toIdx === 0) return celsius;
  else if (toIdx === 1) return celsius * 9 / 5 + 32;
  else if (toIdx === 2) return celsius + 273.15;

  return celsius;
}

/**
 * 时区换算
 */
function convertTimezone(fromIdx, toIdx, offsets) {
  const now = new Date();
  // 计算 UTC 时间戳
  const utcTime = now.getTime() + now.getTimezoneOffset() * 60000;

  const sourceTime = new Date(utcTime + offsets[fromIdx] * 3600000);
  const targetTime = new Date(utcTime + offsets[toIdx] * 3600000);

  const diff = offsets[toIdx] - offsets[fromIdx];
  const diffText = diff >= 0 ? `+${diff}` : `${diff}`;

  return {
    sourceTime: formatTime(sourceTime),
    targetTime: formatTime(targetTime),
    sourceLabel: CONVERTER_CONFIGS.timezone.units[fromIdx],
    targetLabel: CONVERTER_CONFIGS.timezone.units[toIdx],
    diffText,
    formula: `${formatTime(sourceTime)} (${CONVERTER_CONFIGS.timezone.units[fromIdx]}) → ${formatTime(targetTime)} (${CONVERTER_CONFIGS.timezone.units[toIdx]})，时差 ${diffText}h`
  };
}

// ============================================================
// 导出接口
// ============================================================

/**
 * 原子接口：convertUnit
 * 统一单位换算入口
 *
 * @param {Object} params
 * @param {string} params.category - 换算类别
 * @param {number} [params.value] - 待换算数值（时区可不传）
 * @param {string} params.fromUnit - 源单位标识（key）
 * @param {string} params.toUnit - 目标单位标识（key）
 * @returns {Object} 换算结果
 */
function convertUnit(params) {
  const { category, value: inputValue, fromUnit, toUnit } = params;

  // 参数校验
  const config = CONVERTER_CONFIGS[category];
  if (!config) {
    return {
      success: false,
      error: `不支持的换算类别: ${category}`,
      hint: `支持的类别: ${Object.keys(CONVERTER_CONFIGS).join(", ")}`
    };
  }

  // 查找单位索引
  const fromIdx = config.keys.indexOf(fromUnit);
  const toIdx = config.keys.indexOf(toUnit);

  if (fromIdx === -1) {
    return {
      success: false,
      error: `不支持的源单位: ${fromUnit}`,
      hint: `${config.label}支持的单位: ${config.keys.join(", ")}`
    };
  }

  if (toIdx === -1) {
    return {
      success: false,
      error: `不支持的目标单位: ${toUnit}`,
      hint: `${config.label}支持的单位: ${config.keys.join(", ")}`
    };
  }

  // 时区特殊处理
  if (category === "timezone") {
    const tz = convertTimezone(fromIdx, toIdx, config.offsets);
    return {
      success: true,
      result: tz.targetTime,
      formatted: tz.targetTime,
      fromLabel: tz.sourceLabel,
      toLabel: tz.targetLabel,
      formula: tz.formula
    };
  }

  // 参数校验：value
  const value = Number(inputValue);
  if (inputValue == null || inputValue === "" || isNaN(value)) {
    return {
      success: false,
      error: "value 参数必须是有效数值"
    };
  }

  // 同单位直接返回
  if (fromIdx === toIdx) {
    const formatted = formatNumber(value);
    return {
      success: true,
      result: value,
      formatted,
      fromLabel: config.units[fromIdx],
      toLabel: config.units[toIdx],
      formula: `${formatted} ${config.units[fromIdx]} = ${formatted} ${config.units[toIdx]}`
    };
  }

  // 选择换算策略
  let result;
  if (category === "temperature") {
    result = convertTemperature(value, fromIdx, toIdx);
  } else {
    result = linearConvert(config, value, fromIdx, toIdx);
  }

  const formatted = formatNumber(result);
  return {
    success: true,
    result: Number(formatted),
    formatted,
    fromLabel: config.units[fromIdx],
    toLabel: config.units[toIdx],
    formula: `${formatNumber(value)} ${config.units[fromIdx]} = ${formatted} ${config.units[toIdx]}`
  };
}

/**
 * 原子接口：getSupportedUnits
 * 获取指定类别下支持的所有单位
 *
 * @param {Object} params
 * @param {string} params.category - 换算类别
 * @returns {Object} 单位列表
 */
function getSupportedUnits(params) {
  const { category } = params;
  const config = CONVERTER_CONFIGS[category];

  if (!config) {
    return {
      success: false,
      error: `不支持的换算类别: ${category}`,
      categories: Object.keys(CONVERTER_CONFIGS).map(k => ({ key: k, label: CONVERTER_CONFIGS[k].label }))
    };
  }

  return {
    success: true,
    category,
    label: config.label,
    units: config.keys.map((key, i) => ({
      key,
      label: config.units[i]
    }))
  };
}

// ============================================================
// 小程序 AI 框架会调用此入口
// ============================================================
module.exports = {
  convertUnit,
  getSupportedUnits
};
