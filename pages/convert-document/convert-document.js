const { BASE_URL, request } = require("../../utils/request");

const DOC_MAX_SIZE = 20 * 1024 * 1024; // 20MB

// 源格式 → 可转换的目标格式映射
const FORMAT_MAP = {
  pdf: [
    { label: "Word", value: "docx" },
    { label: "图片", value: "png" }
  ],
  doc: [{ label: "PDF", value: "pdf" }],
  docx: [{ label: "PDF", value: "pdf" }],
  xls: [{ label: "PDF", value: "pdf" }],
  xlsx: [{ label: "PDF", value: "pdf" }],
  ppt: [{ label: "PDF", value: "pdf" }],
  pptx: [{ label: "PDF", value: "pdf" }]
};

const PAGE_SIZES = [
  { label: "默认", value: "default" },
  { label: "A4", value: "a4" },
  { label: "Letter", value: "letter" }
];

Page({
  data: {
    filePath: "",
    fileName: "",
    fileSize: 0,
    fileSizeText: "",
    sourceFormat: "",
    targetFormats: [],
    targetFormat: "",
    pageSizeIndex: 0,
    pageSizes: PAGE_SIZES,
    uploading: false,
    progress: 0,
    progressText: "",
    taskId: "",
    pollTimer: null
  },

  onUnload() {
    this.clearPollTimer();
  },

  chooseDocument() {
    wx.chooseMessageFile({
      count: 1,
      type: "file",
      extension: ["pdf", "doc", "docx", "xls", "xlsx", "ppt", "pptx"],
      success: (res) => {
        const file = res.tempFiles[0];
        const ext = file.name.split(".").pop().toLowerCase();
        const size = file.size || 0;

        if (size > DOC_MAX_SIZE) {
          wx.showToast({ title: "文件不能超过20MB", icon: "none" });
          return;
        }

        const formats = FORMAT_MAP[ext] || [];
        if (formats.length === 0) {
          wx.showToast({ title: "暂不支持该格式", icon: "none" });
          return;
        }

        this.setData({
          filePath: file.path,
          fileName: file.name,
          fileSize: size,
          fileSizeText: this.formatSize(size),
          sourceFormat: ext,
          targetFormats: formats,
          targetFormat: formats[0].value
        });
      }
    });
  },

  selectFormat(event) {
    this.setData({ targetFormat: event.currentTarget.dataset.value });
  },

  onPageSizeChange(event) {
    this.setData({ pageSizeIndex: Number(event.detail.value) });
  },

  startConvert() {
    if (!this.data.filePath) {
      wx.showToast({ title: "请先选择文档", icon: "none" });
      return;
    }

    const token = wx.getStorageSync("token");
    this.setData({
      uploading: true,
      progress: 0,
      progressText: "上传中...",
      taskId: ""
    });

    wx.uploadFile({
      url: `${BASE_URL}/api/convert/upload`,
      filePath: this.data.filePath,
      name: "file",
      formData: {
        type: "document",
        sourceFormat: this.data.sourceFormat,
        targetFormat: this.data.targetFormat,
        pageSize: PAGE_SIZES[this.data.pageSizeIndex].value
      },
      header: {
        Authorization: token ? `Bearer ${token}` : ""
      },
      success: (res) => {
        let data = {};
        try {
          data = JSON.parse(res.data || "{}");
        } catch (error) {
          data = {};
        }
        const taskId = data.taskId || (data.data && data.data.taskId);
        if (!taskId) {
          wx.showToast({ title: data.message || "任务创建失败", icon: "none" });
          return;
        }
        this.setData({ taskId, progress: 50, progressText: "上传完成，等待处理" });
        this.pollProgress(taskId);
      },
      fail: (err) => {
        wx.showToast({
          title: err.errMsg === "request:fail timeout" ? "上传超时" : "上传失败",
          icon: "none"
        });
      },
      complete: () => {
        this.setData({ uploading: false });
      }
    });
  },

  pollProgress(taskId) {
    this.clearPollTimer();
    const run = () => {
      request({ url: `/api/convert/status/${taskId}` })
        .then((data) => {
          const task = data.data || data;
          const progress = Number(task.progress || 0);
          this.setData({
            progress: 50 + Math.round(progress * 0.5),
            progressText: progress < 100 ? `转换中 ${progress}%` : "转换完成"
          });

          if (task.status === "completed") {
            this.clearPollTimer();
            const downloadUrl = `${BASE_URL}/api/convert/download/${taskId}`;
            wx.navigateTo({
              url: `/pages/result/result?type=document&format=${this.data.targetFormat}&url=${encodeURIComponent(downloadUrl)}`
            });
            return;
          }

          if (task.status === "failed") {
            this.clearPollTimer();
            wx.showToast({ title: "转换失败", icon: "none" });
            this.setData({ uploading: false, progressText: "" });
            return;
          }

          this.data.pollTimer = setTimeout(run, 1500);
        })
        .catch(() => {
          this.clearPollTimer();
        });
    };
    run();
  },

  clearPollTimer() {
    if (this.data.pollTimer) {
      clearTimeout(this.data.pollTimer);
      this.data.pollTimer = null;
    }
  },

  formatSize(bytes) {
    if (bytes < 1024) return bytes + " B";
    if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + " KB";
    return (bytes / (1024 * 1024)).toFixed(1) + " MB";
  }
});
