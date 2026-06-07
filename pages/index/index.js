const { logUserAction } = require("../../utils/debug");

Page({
  data: {
    keyword: "",
    categories: [
      {
        title: "图片转换",
        desc: "PNG / JPG / WEBP",
        icon: "🖼",
        path: "/pages/convert-image/convert-image",
        enabled: true
      },
      {
        title: "单位转换",
        desc: "长度 / 汇率 / 时区",
        icon: "🔄",
        path: "/pages/unit-convert/unit-convert",
        enabled: true
      },
      {
        title: "PDF转换",
        desc: "PDF / Word / Excel / PPT",
        icon: "📄",
        path: "/pages/convert-document/convert-document",
        enabled: true
      },
      {
        title: "视频转GIF",
        desc: "MP4 / MOV / WEBM",
        icon: "🎬",
        path: "/pages/convert-video/convert-video",
        enabled: true
      }
    ],
    quickEntrances: [
      { title: "图片转换", icon: "🪄", path: "/pages/convert-image/convert-image" },
      { title: "PDF转换", icon: "📄", path: "/pages/convert-document/convert-document" },
      { title: "视频转GIF", icon: "🎬", path: "/pages/convert-video/convert-video" },
      { title: "单位转换", icon: "🔄", path: "/pages/unit-convert/unit-convert" }
    ]
  },

  onSearchInput(event) {
    this.setData({ keyword: event.detail.value });
  },

  onCategoryTap(event) {
    const item = event.currentTarget.dataset.item;
    logUserAction("index.categoryTap", {
      title: item && item.title,
      path: item && item.path,
      enabled: item && item.enabled
    });
    if (!item.enabled) {
      wx.showToast({ title: "即将上线", icon: "none" });
      return;
    }
    wx.navigateTo({ url: item.path });
  },

  onQuickTap(event) {
    const path = event.currentTarget.dataset.path;
    logUserAction("index.quickTap", { path });
    wx.navigateTo({ url: path });
  }
});
