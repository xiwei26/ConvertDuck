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
        title: "视频转换",
        desc: "短视频 / GIF",
        icon: "🎬",
        path: "/pages/convert-video/convert-video",
        enabled: true
      },
      {
        title: "文档转换",
        desc: "PDF / Word",
        icon: "📄",
        enabled: false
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
      { title: "视频裁剪", icon: "✂️", path: "/pages/convert-video/convert-video" }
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
