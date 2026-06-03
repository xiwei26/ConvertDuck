const { BASE_URL, request } = require("../../utils/request");
const { logUserAction } = require("../../utils/debug");

const DOC_MAX_SIZE = 20 * 1024 * 1024; // 20MB
const CHUNK_SIZE = 1024 * 1024; // 1MB per chunk
const IMAGE_SOURCE_FORMATS = ["png", "jpg", "jpeg"];

// 源格式 → 可转换的目标格式映射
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
    const fileSize = stat.size;

    this.ensureUploadSafe()
      .then(() => {
        if (fileSize <= 1.8 * 1024 * 1024) {
          this.directUpload();
        } else {
          this.chunkedUpload(fileSize);
        }
      })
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
      wx.uploadFile({
        url: `${BASE_URL}/api/convert/check-image`,
        filePath: this.data.filePath,
        name: "file",
        timeout: 60000,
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

  // 小文件直接上传
  directUpload() {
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
      timeout: 120000,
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
        this.setData({ taskId, progress: 40, progressText: "上传完成，等待处理" });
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

  readChunk(fs, filePath, position, length) {
    return new Promise((resolve, reject) => {
      fs.readFile({
        filePath,
        position,
        length,
        success: resolve,
        fail: reject
      });
    });
  },

  // 大文件分片上传（复用视频转换的分片逻辑）
  async chunkedUpload(fileSize) {
    const token = wx.getStorageSync("token");
    const fs = wx.getFileSystemManager();

    this.setData({ uploading: true, progress: 0, progressText: "准备上传...", taskId: "" });

    const baseFormData = {
      type: "document",
      sourceFormat: this.data.sourceFormat,
      targetFormat: this.data.targetFormat,
      pageSize: PAGE_SIZES[this.data.pageSizeIndex].value
    };

    let persistentPath = "";
    try {
      const totalChunks = Math.ceil(fileSize / CHUNK_SIZE);
      const fileId = Date.now().toString(36) + Math.random().toString(36).substr(2, 8).toUpperCase();

      // 将 chooseMessageFile 返回的临时文件复制到持久目录，防止中途被系统清理
      persistentPath = `${wx.env.USER_DATA_PATH}/upload_${fileId}`;
      fs.copyFileSync(this.data.filePath, persistentPath);

      // 逐片上传
      for (let i = 0; i < totalChunks; i++) {
        this.setData({ progressText: `上传分片 ${i + 1}/${totalChunks}` });

        const start = i * CHUNK_SIZE;
        const length = Math.min(CHUNK_SIZE, fileSize - start);
        const chunkResult = await this.readChunk(fs, persistentPath, start, length);

        const chunkPath = `${wx.env.USER_DATA_PATH}/chunk_${fileId}_${i}`;
        fs.writeFileSync(chunkPath, chunkResult.data);

        await new Promise((resolve, reject) => {
          wx.uploadFile({
            url: `${BASE_URL}/api/convert/upload-chunk`,
            filePath: chunkPath,
            name: "file",
            timeout: 120000,
            formData: {
              type: baseFormData.type,
              sourceFormat: baseFormData.sourceFormat,
              targetFormat: baseFormData.targetFormat,
              pageSize: baseFormData.pageSize,
              fileId,
              chunkIndex: String(i),
              totalChunks: String(totalChunks)
            },
            header: {
              Authorization: token ? `Bearer ${token}` : ""
            },
            success: (res) => {
              try { fs.unlinkSync(chunkPath); } catch (e) { /* ignore */ }
              if (res.statusCode >= 200 && res.statusCode < 300) {
                resolve(res);
              } else {
                let errMsg = "上传失败";
                try { errMsg = JSON.parse(res.data).message || errMsg; } catch (e) { /* ignore */ }
                reject(new Error(errMsg));
              }
            },
            fail: (error) => {
              console.error("document chunk upload failed", error);
              reject(error);
            }
          });
        });

        // 上传进度：分片阶段占 40%
        const progress = Math.round((i + 1) / totalChunks * 40);
        this.setData({ progress });
      }

      // 合并分片
      this.setData({ progressText: "合并文件中...", progress: 42 });

      const mergeResult = await new Promise((resolve, reject) => {
        wx.request({
          url: `${BASE_URL}/api/convert/upload-merge`,
          method: "POST",
          header: {
            Authorization: token ? `Bearer ${token}` : "",
            "Content-Type": "application/json"
          },
          data: {
            type: baseFormData.type,
            sourceFormat: baseFormData.sourceFormat,
            targetFormat: baseFormData.targetFormat,
            pageSize: baseFormData.pageSize,
            fileId,
            totalChunks,
            originalName: this.data.fileName || "document"
          },
          success: (res) => {
            if (res.statusCode >= 200 && res.statusCode < 300) {
              resolve(res.data);
            } else {
              reject(new Error((res.data && res.data.message) || "合并失败"));
            }
          },
          fail: (error) => {
            console.error("document chunk merge failed", error);
            reject(error);
          }
        });
      });

      const taskId = mergeResult.taskId || (mergeResult.data && mergeResult.data.taskId);
      if (!taskId) {
        throw new Error(mergeResult.message || "任务创建失败");
      }

      this.setData({ taskId, progress: 45, progressText: "上传完成，等待处理" });
      this.pollProgress(taskId);
    } catch (err) {
      console.error("document upload failed", err);
      let errMsg = "上传失败";
      if (err.message) {
        errMsg = err.message;
      } else if (err.errMsg) {
        const raw = err.errMsg;
        if (raw.indexOf("timeout") !== -1 || raw.indexOf("time out") !== -1) {
          errMsg = "上传超时，请检查网络后重试";
        } else if (raw.indexOf("position") !== -1) {
          errMsg = "文件读取异常，请重新选择文件后重试";
        }
      }
      wx.showToast({ title: errMsg, icon: "none" });
      this.setData({ uploading: false, progressText: "" });
    } finally {
      // 清理持久化副本
      if (persistentPath) {
        try { fs.unlinkSync(persistentPath); } catch (e) { /* ignore */ }
      }
    }
  },

  pollProgress(taskId) {
    this.clearPollTimer();
    const baseProgress = this.data.progress || 45;
    const run = () => {
      request({ url: `/api/convert/status/${taskId}` })
        .then((data) => {
          const task = data.data || data;
          const progress = Number(task.progress || 0);
          // 后端进度映射到剩余区间（baseProgress ~ 100）
          this.setData({
            progress: baseProgress + Math.round((100 - baseProgress) * progress / 100),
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
