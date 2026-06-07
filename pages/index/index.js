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
        enabled: false
      }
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

  onShareAppMessage() {
    return {
      title: "万能格式转换鸭 - 图片、文档、视频一键转换",
      path: "/pages/index/index"
    };
  },

  onShareTimeline() {
    return {
      title: "万能格式转换鸭 - 图片转换、单位换算，一点就转。",
      query: ""
    };
  }

});
