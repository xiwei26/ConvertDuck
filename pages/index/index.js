const { logUserAction } = require("../../utils/debug");

Page({
  data: {
    categories: [
      {
        title: "普通文档转换",
        desc: "PDF / Word / Excel / PPT",
        icon: "📄",
        path: "/pages/convert-document/convert-document",
        enabled: true
      },
      {
        title: "PDF专项工具",
        desc: "分页 / 合并",
        icon: "📑",
        path: "/pages/pdf-tools/pdf-tools",
        enabled: true
      },

      {
        title: "常用单位换算",
        desc: "长度 / 汇率 / 时区",
        icon: "🔄",
        path: "/pages/unit-convert/unit-convert",
        enabled: true
      },


      {
        title: "图片格式转换",
        desc: "PNG / JPG / WEBP",
        icon: "🖼",
        path: "/pages/convert-image/convert-image",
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
