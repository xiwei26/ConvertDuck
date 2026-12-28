const { BASE_URL, request } = require("../../utils/request");
const { logUserAction } = require("../../utils/debug");

function displayTime(value) {
  const date = new Date(value);
  if (!value || !Number.isFinite(date.getTime())) return "";
  const two = (n) => (n < 10 ? "0" : "") + n;
  return `${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())} ${two(date.getHours())}:${two(date.getMinutes())}`;
}

function toRecord(item) {
  const format = (item.outputFormat || item.targetFormat || "").toLowerCase();
  const source = (item.sourceFormat || "").toUpperCase();
  const target = (item.targetFormat || format).toUpperCase();
  const expectedUrl = `${BASE_URL}/api/user/history/${item.id}/download`;
  const available = item.status === "success" && !item.expired && item.downloadUrl === expectedUrl;
  return {
    id: item.id,
    type: item.type,
    name: `${source} → ${target}${format === "zip" ? "（ZIP）" : ""}`,
    format,
    url: available ? expectedUrl : "",
    statusText: available ? "重新下载" : item.status === "failed" ? "转换失败" : item.expired ? "已过期" : "仅记录",
    createdAt: displayTime(item.createdAt)
  };
}

Page({
  data: {
    loading: true,
    loadFailed: false,
    records: []
  },

  loadVersion: 0,

  onShow() {
    this.fetchHistory();
  },

  onHide() {
    this.loadVersion++;
  },

  onUnload() {
    this.loadVersion++;
  },

  async fetchHistory() {
    const version = ++this.loadVersion;
    this.setData({ loading: true, loadFailed: false });
    try {
      await getApp().ensureLogin();
      if (version !== this.loadVersion) return;
      const data = await request({ url: "/api/user/history?limit=10" });
      if (version !== this.loadVersion) return;
      this.setData({ records: data.items.slice(0, 10).map(toRecord), loading: false });
    } catch {
      if (version === this.loadVersion) this.setData({ records: [], loading: false, loadFailed: true });
    }
  },

  openRecord(event) {
    const item = this.data.records[event.currentTarget.dataset.index];
    if (!item || this.opening) return;
    logUserAction("history.openRecord", {
      id: item.id,
      type: item.type,
      format: item.format,
      hasUrl: Boolean(item.url)
    });
    if (!item.url) {
      wx.showToast({ title: "文件不可用，请重新转换", icon: "none" });
      return;
    }
    this.opening = true;
    wx.navigateTo({
      url: `/pages/result/result?type=${encodeURIComponent(item.type)}&format=${encodeURIComponent(item.format)}&url=${encodeURIComponent(item.url)}`,
      fail: () => wx.showToast({ title: "无法打开，请稍后重试", icon: "none" }),
      complete: () => { this.opening = false; }
    });
  }
});
