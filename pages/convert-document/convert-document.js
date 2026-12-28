const { stopPolling, watchJob } = require("../../utils/jobProgress");
const { checkImageContent, IMAGE_MAX_SIZE } = require("../../utils/imageCheck");
const { uploadAndCreateConvertJob, inferMimeType } = require("./utils/storageUpload");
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
    wordMode: "layout",
    pageSizeIndex: 0,
    pageSizes: PAGE_SIZES,
    uploading: false,
    progress: 0,
    progressText: "",
    taskId: ""
  },

  onShow() {
    this._hidden = false;
    if (this.data.taskId && this.data.uploading) this.pollProgress(this.data.taskId);
  },

  onHide() {
    this._hidden = true;
    stopPolling(this);
  },

  onUnload() {
    this._unloaded = true;
    stopPolling(this);
  },

  chooseDocument() {
    if (this.data.uploading) return;
    logUserAction("convert-document.chooseDocument");
    wx.chooseMessageFile({
      count: 1,
      type: "file",
      extension: ["pdf", "png", "jpg", "jpeg", "doc", "docx", "xls", "xlsx", "ppt", "pptx"],
      success: (res) => {
        if (this._unloaded || this.data.uploading) return;
        const file = res.tempFiles[0];
        const ext = file.name.split(".").pop().toLowerCase();
        const size = file.size || 0;

        if (IMAGE_SOURCE_FORMATS.includes(ext) && size > IMAGE_MAX_SIZE) {
          wx.showToast({ title: "请选择不超过 10MB 的图片", icon: "none" });
          return;
        }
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
    if (this.data.uploading) return;
    const targetFormat = event.currentTarget.dataset.value;
    logUserAction("convert-document.selectFormat", {
      sourceFormat: this.data.sourceFormat,
      targetFormat
    });
    this.setData({ targetFormat });
  },

  onPageSizeChange(event) {
    if (this.data.uploading) return;
    this.setData({ pageSizeIndex: Number(event.detail.value) });
  },

  selectWordMode(event) {
    if (!this.data.uploading) this.setData({ wordMode: event.currentTarget.dataset.mode });
  },

  startConvert() {
    if (this.data.uploading) return;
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

    const filePath = this.data.filePath;
    this.setData({ uploading: true, progress: 0 });
    return this.ensureUploadSafe()
      .then(() => {
        if (this._unloaded) return;
        if (filePath !== this.data.filePath) throw new Error("文件已更换，请重新转换");
        const stat = wx.getFileSystemManager().statSync(filePath);
        return this.uploadAndCreateJob(stat.size);
      })
      .catch((error) => {
        if (this._unloaded) return;
        wx.showToast({ title: error.message || "文件安全检测失败", icon: "none" });
        this.setData({ uploading: false, progressText: "" });
      });
  },

  ensureUploadSafe() {
    if (!IMAGE_SOURCE_FORMATS.includes(this.data.sourceFormat)) {
      return Promise.resolve();
    }

    this.setData({ progressText: "图片安全检测中..." });
    return checkImageContent(this.data.filePath);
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
        wordMode: this.data.wordMode,
        pageSize,
        onProgress: (progress, text) => {
          if (!this._unloaded) this.setData({ progress, progressText: text });
        }
      });

      if (this._unloaded) return;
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
      if (this._unloaded) return;
      wx.showToast({ title: err.message || "上传失败", icon: "none" });
      this.setData({ uploading: false, progressText: "" });
    }
  },

  pollProgress(taskId) {
    return watchJob(this, taskId, "document", this.data.targetFormat);
  },

  formatSize(bytes) {
    if (bytes < 1024) return bytes + " B";
    if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + " KB";
    return (bytes / (1024 * 1024)).toFixed(1) + " MB";
  }
});
