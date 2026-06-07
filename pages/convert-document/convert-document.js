const { BASE_URL, request } = require("../../utils/request");
const { uploadAndCreateConvertJob, inferMimeType } = require("../../utils/storageUpload");
const { logUserAction } = require("../../utils/debug");

const DOC_MAX_SIZE = 20 * 1024 * 1024;
const IMAGE_SOURCE_FORMATS = ["png", "jpg", "jpeg"];

const FORMAT_MAP = {
  pdf: [
    { label: "Word", value: "docx" },
    { label: "PNG", value: "png" },
    { label: "JPG", value: "jpg" }
  ],
  png: [{ label: "PDF", value: "pdf" }],
  jpg: [{ label: "PDF", value: "pdf" }],
  jpeg: [{ label: "PDF", value: "pdf" }],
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
    logUserAction("convert-document.chooseDocument");
    wx.chooseMessageFile({
      count: 1,
      type: "file",
      extension: ["pdf", "png", "jpg", "jpeg", "doc", "docx", "xls", "xlsx", "ppt", "pptx"],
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
    const targetFormat = event.currentTarget.dataset.value;
    logUserAction("convert-document.selectFormat", {
      sourceFormat: this.data.sourceFormat,
      targetFormat
    });
    this.setData({ targetFormat });
  },

  onPageSizeChange(event) {
    this.setData({ pageSizeIndex: Number(event.detail.value) });
  },

  startConvert() {
    logUserAction("convert-document.startConvert", {
      hasFile: Boolean(this.data.filePath),
      sourceFormat: this.data.sourceFormat,
      targetFormat: this.data.targetFormat,
      fileSize: this.data.fileSize
    });

    if (!this.data.filePath) {
      wx.showToast({ title: "请先选择文档", icon: "none" });
      return;
    }

    const fs = wx.getFileSystemManager();
    const stat = fs.statSync(this.data.filePath);

    this.ensureUploadSafe()
      .then(() => this.uploadAndCreateJob(stat.size))
      .catch((error) => {
        wx.showToast({ title: error.message || "文件安全检测失败", icon: "none" });
        this.setData({ uploading: false, progressText: "" });
      });
  },

  ensureUploadSafe() {
    if (!IMAGE_SOURCE_FORMATS.includes(this.data.sourceFormat)) {
      return Promise.resolve();
    }

    this.setData({ uploading: true, progress: 0, progressText: "图片安全检测中..." });
    return this.checkImageContent();
  },

  checkImageContent() {
    const token = wx.getStorageSync("token");

    return new Promise((resolve, reject) => {
      const header = {};
      if (token) {
        header.Authorization = `Bearer ${token}`;
      }
      wx.uploadFile({
        url: `${BASE_URL}/api/convert/check-image`,
        filePath: this.data.filePath,
        name: "file",
        timeout: 60000,
        header,
        success: (res) => {
          let data = {};
          try {
            data = JSON.parse(res.data || "{}");
          } catch (error) {
            data = {};
          }

          if (res.statusCode >= 200 && res.statusCode < 300) {
            resolve(data);
            return;
          }

          reject(new Error(data.message || "图片安全检测失败，请重新选择图片"));
        },
        fail: reject
      });
    });
  },

  async uploadAndCreateJob(fileSize) {
    const pageSize = PAGE_SIZES[this.data.pageSizeIndex].value;

    this.setData({
      uploading: true,
      progress: 0,
      progressText: "准备上传...",
      taskId: ""
    });

    try {
      const job = await uploadAndCreateConvertJob({
        type: "document",
        filePath: this.data.filePath,
        fileName: this.data.fileName || "document",
        fileSize,
        mimeType: inferMimeType(this.data.fileName, "document", this.data.sourceFormat),
        sourceFormat: this.data.sourceFormat,
        targetFormat: this.data.targetFormat,
        pageSize,
        onProgress: (progress, text) => {
          this.setData({ progress, progressText: text });
        }
      });

      const taskId = job.taskId || (job.data && job.data.taskId);
      if (!taskId) {
        throw new Error(job.message || "任务创建失败");
      }

      this.setData({
        taskId,
        progress: 85,
        progressText: "上传完成，等待处理"
      });
      this.pollProgress(taskId);
    } catch (err) {
      console.error("document upload failed", err);
      wx.showToast({ title: err.message || "上传失败", icon: "none" });
      this.setData({ uploading: false, progressText: "" });
    }
  },

  pollProgress(taskId) {
    this.clearPollTimer();
    const run = () => {
      request({ url: `/api/convert/status/${encodeURIComponent(taskId)}` })
        .then((data) => {
          const task = data.data || data;
          const progress = Number(task.progress || 0);
          this.setData({
            progress: 85 + Math.round(progress * 0.15),
            progressText: progress < 100 ? `转换中 ${progress}%` : "转换完成"
          });

          if (task.status === "completed") {
            this.clearPollTimer();
            this.setData({ uploading: false, progressText: "" });
            const downloadUrl = `${BASE_URL}/api/convert/download/${encodeURIComponent(taskId)}`;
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
          this.setData({ uploading: false, progressText: "" });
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
