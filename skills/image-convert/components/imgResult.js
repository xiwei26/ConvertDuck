/**
 * 图片转换结果卡片 — 原子组件
 */

Component({
  properties: {
    result: {
      type: Object,
      value: {}
    }
  },

  data: {
    displayText: "",
    showError: false,
    errorMsg: ""
  },

  observers: {
    result(val) {
      if (!val) return;

      if (val.success === false) {
        this.setData({
          showError: true,
          errorMsg: val.error || "转换失败",
          displayText: ""
        });
        return;
      }

      const sourceLabel = val.sourceLabel || val.sourceFormat;
      const targetLabel = val.targetLabel || val.targetFormat;
      const display = val.sourceFormat === val.targetFormat
        ? `${sourceLabel} → ${targetLabel}（同格式）`
        : `${sourceLabel} → ${targetLabel}`;

      this.setData({
        showError: false,
        errorMsg: "",
        displayText: display
      });
    }
  }
});
