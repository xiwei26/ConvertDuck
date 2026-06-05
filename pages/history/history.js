const { request } = require("../../utils/request");
const { logUserAction } = require("../../utils/debug");

Page({
  data: {
    loading: true,
    records: []
  },

  onShow() {
    this.fetchHistory();
  },

  fetchHistory() {
    this.setData({ loading: true });
    request({ url: "/api/user/history?limit=10" })
      .then((data) => {
        const list = data.items || [];
        const records = list.slice(0, 10).map((item) => ({
          id: item.id,
          type: item.type || "image",
          name: item.sourceFormat
            ? `${item.sourceFormat.toUpperCase()} → ${item.targetFormat.toUpperCase()}`
            : "转换文件",
          formatName: `${(item.targetFormat || "").toUpperCase()} 转换`,
          format: (item.targetFormat || "").toUpperCase(),
          url: item.url || item.fileUrl || "",
          status: item.status || "success",
          statusText: item.status === "failed" ? "失败" : "完成",
          createdAt: item.createdAt || ""
        }));
        this.setData({ records });
      })
      .catch(() => {
        this.setData({ records: [] });
      })
      .finally(() => {
        this.setData({ loading: false });
      });
  },

  openRecord(event) {
    const item = event.currentTarget.dataset.item;
    logUserAction("history.openRecord", {
      id: item && item.id,
      type: item && item.type,
      format: item && item.format,
      hasUrl: Boolean(item && item.url)
    });
    if (!item.url) {
      wx.showToast({ title: "记录暂无文件", icon: "none" });
      return;
    }
    wx.navigateTo({
      url: `/pages/result/result?type=${item.type}&format=${item.format.toLowerCase()}&url=${encodeURIComponent(item.url)}`
    });
  }
});
