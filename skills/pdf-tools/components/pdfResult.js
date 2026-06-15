/**
 * PDF 工具结果卡片 — 原子组件
 */

Component({
  properties: {
    result: {
      type: Object,
      value: {}
    },
    // action: "split" | "merge"
    action: {
      type: String,
      value: "split"
    }
  },

  data: {
    displayTitle: "",
    displayText: "",
    showError: false,
    errorMsg: ""
  },

  observers: {
    "result, action"(result, action) {
      if (!result || !action) return;

      if (result.success === false) {
        this.setData({
          showError: true,
          errorMsg: result.error || "操作失败",
          displayTitle: "",
          displayText: ""
        });
        return;
      }

      if (action === "split") {
        this.setData({
          showError: false,
          displayTitle: "PDF 分页提取",
          displayText: result.pages
            ? `提取页码范围: ${result.pages}`
            : "分页提取任务已创建"
        });
      } else if (action === "merge") {
        this.setData({
          showError: false,
          displayTitle: "PDF 合并",
          displayText: result.mergedCount
            ? `合并 ${result.mergedCount} 个文件`
            : "合并任务已创建"
        });
      }
    }
  }
});
