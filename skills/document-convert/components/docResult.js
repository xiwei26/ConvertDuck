/**
 * 文档转换结果卡片 — 原子组件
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
    errorMsg: "",
    showDetail: false
  },

  observers: {
    result(val) {
      if (!val) return;

      if (val.success === false) {
        this.setData({
          showError: true,
          errorMsg: val.error || "转换失败",
          displayText: "",
          showDetail: false
        });
        return;
      }

      let display = `将 ${val.sourceLabel || val.sourceFormat} 转换为 ${val.targetLabel || val.targetFormat}`;
      if (val.downloadUrl) {
        display += "，已完成";
      }

      this.setData({
        showError: false,
        errorMsg: "",
        displayText: display,
        showDetail: !!val.downloadUrl
      });
    }
  }
});
