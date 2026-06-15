/**
 * 单位换算结果卡片 — 原子组件
 *
 * 将 convertUnit 接口的返回数据渲染为对话流中的 GUI 卡片。
 */

Component({
  properties: {
    // 原子接口返回的完整结果数据
    result: {
      type: Object,
      value: {}
    }
  },

  data: {
    displayResult: "",
    displayFormula: "",
    showError: false,
    errorMsg: ""
  },

  observers: {
    result(val) {
      if (!val) return;

      if (val.success === false) {
        this.setData({
          showError: true,
          errorMsg: val.error || "换算失败",
          displayResult: "",
          displayFormula: ""
        });
        return;
      }

      this.setData({
        showError: false,
        errorMsg: "",
        displayResult: val.formula || `${val.formatted || val.result} ${val.toLabel || ""}`,
        displayFormula: ""
      });
    }
  }
});
