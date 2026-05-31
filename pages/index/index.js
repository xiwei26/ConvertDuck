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
        title: "文档转换",
        desc: "PDF / Word / Excel / PPT",
        icon: "📄",
        path: "/pages/convert-document/convert-document",
        enabled: true
      },
      {
        title: "音频转换",
        desc: "MP3 / AAC",
        icon: "🎧",
        enabled: false
      }
    ],
    quickEntrances: [
      { title: "最近记录", icon: "🕘", path: "/pages/history/history" },
      { title: "图片压缩", icon: "🪄", path: "/pages/convert-image/convert-image" },
      { title: "文档转PDF", icon: "📄", path: "/pages/convert-document/convert-document" },
      { title: "单位转换", icon: "🔄", path: "/pages/unit-convert/unit-convert" }
    ]
  },

  onSearchInput(event) {
    this.setData({ keyword: event.detail.value });
  },

  onCategoryTap(event) {
    const item = event.currentTarget.dataset.item;
    if (!item.enabled) {
      wx.showToast({ title: "即将上线", icon: "none" });
      return;
    }
    wx.navigateTo({ url: item.path });
  },

  onQuickTap(event) {
    const path = event.currentTarget.dataset.path;
    wx.navigateTo({ url: path });
  }
});
