const { request } = require("../../utils/request");
const { uploadFileToStorage } = require("../../utils/storageUpload");

const PDF_MAX_SIZE = 20 * 1024 * 1024;
const MERGE_MAX_TOTAL_SIZE = 100 * 1024 * 1024;

function formatSize(bytes) {
  const size = Number(bytes || 0);
  if (size < 1024) return `${size} B`;
  if (size < 1024 * 1024) return `${(size / 1024).toFixed(1)} KB`;
  return `${(size / (1024 * 1024)).toFixed(1)} MB`;
}

function isValidPageRange(value) {
  const text = String(value || "").trim();
  if (!text) return false;
  const parts = text.split(",");

  return parts.every((part) => {
    const trimmed = part.trim();
    const match = trimmed.match(/^(\d+)(?:\s*-\s*(\d+))?$/);
    if (!match) return false;
    const start = Number(match[1]);
    const end = match[2] ? Number(match[2]) : start;
    return start >= 1 && end >= start;
  });
}

Page({
  data: {
    activeTab: "split",
    // 分页相关
    splitFile: null,
    splitPages: "",
    splitTaskId: null,
    splitStatus: null,
    splitProgress: 0,
    // 合并相关
    mergeFiles: [],
    mergeTaskId: null,
    mergeStatus: null,
    mergeProgress: 0,
    mergeUploading: false
  },

  onHide() {
    this.clearPollTimers();
  },

  onUnload() {
    this.clearPollTimers();
  },

  onTabChange(e) {
    const tab = e.currentTarget.dataset.tab;
    this.setData({ activeTab: tab });
  },

  // ========== 分页功能 ==========

  onChooseSplitFile() {
    wx.chooseMessageFile({
      count: 1,
      type: "file",
      extension: ["pdf"],
      success: (res) => {
        const file = res.tempFiles[0];
        if (file.size > PDF_MAX_SIZE) {
          wx.showToast({ title: "文件不能超过20MB", icon: "none" });
          return;
        }
        this.setData({
          splitFile: {
            path: file.path,
            name: file.name,
            size: file.size,
            sizeText: formatSize(file.size)
          },
          splitPages: "",
          splitTaskId: null,
          splitStatus: null,
          splitProgress: 0,
          splitResult: null
        });
      }
    });
  },

  onSplitPagesInput(e) {
    this.setData({ splitPages: e.detail.value });
  },

  onStartSplit() {
    const { splitFile, splitPages } = this.data;
    if (!splitFile) {
      wx.showToast({ title: "请先选择 PDF 文件", icon: "none" });
      return;
    }
    if (!splitPages.trim()) {
      wx.showToast({ title: "请输入页码范围", icon: "none" });
      return;
    }
    if (!isValidPageRange(splitPages)) {
      wx.showToast({ title: "页码格式不正确", icon: "none" });
      return;
    }
    if (this.data.splitStatus) return;

    this.setData({ splitStatus: "uploading", splitProgress: 5 });

    uploadFileToStorage({
      filePath: splitFile.path,
      fileName: splitFile.name,
      fileSize: splitFile.size,
      type: "document",
      sourceFormat: "pdf",
      onProgress: (p) => this.setData({ splitProgress: p })
    })
      .then((uploadResult) => {
        this.setData({ splitProgress: 50 });
        return request({
          url: "/api/convert/create-job",
          method: "POST",
          data: {
            type: "document",
            s3Key: uploadResult.s3Key,
            fileName: splitFile.name,
            fileSize: splitFile.size,
            sourceFormat: "pdf",
            targetFormat: "pdf",
            operation: "pdf_split",
            pages: splitPages
          }
        });
      })
      .then((jobResult) => {
        this.setData({
          splitTaskId: jobResult.taskId,
          splitStatus: "queued",
          splitProgress: 55
        });
        this.pollSplitStatus();
      })
      .catch((err) => {
        console.error("分页失败:", err);
        this.setData({ splitStatus: null, splitProgress: 0 });
        if (err.message !== "UNAUTHORIZED") {
          wx.showToast({ title: "分页失败，请重试", icon: "none" });
        }
      });
  },

  pollSplitStatus() {
    const taskId = this.data.splitTaskId;
    if (!taskId) return;
    this.clearSplitPollTimer();

    const poll = () => {
      request({ url: `/api/convert/status/${encodeURIComponent(taskId)}` })
        .then((status) => {
          this.setData({
            splitStatus: status.status,
            splitProgress: Number(status.progress || this.data.splitProgress)
          });

          if (status.status === "completed") {
            this.clearSplitPollTimer();
            this.setData({ splitResult: status.result });
          } else if (status.status === "failed") {
            this.clearSplitPollTimer();
            wx.showToast({ title: status.failedReason || "分页失败", icon: "none" });
          } else {
            this.splitPollTimer = setTimeout(poll, 1500);
          }
        })
        .catch(() => {
          this.splitPollTimer = setTimeout(poll, 2000);
        });
    };

    poll();
  },

  onDownloadSplit() {
    const result = this.data.splitResult;
    if (!result || !result.downloadUrl) {
      wx.showToast({ title: "文件未准备好", icon: "none" });
      return;
    }
    wx.downloadFile({
      url: result.downloadUrl,
      success: (res) => {
        wx.openDocument({
          filePath: res.tempFilePath,
          fileType: "pdf"
        });
      },
      fail: () => {
        wx.showToast({ title: "下载失败", icon: "none" });
      }
    });
  },

  onResetSplit() {
    this.clearSplitPollTimer();
    this.setData({
      splitFile: null,
      splitPages: "",
      splitTaskId: null,
      splitStatus: null,
      splitProgress: 0,
      splitResult: null
    });
  },

  // ========== 合并功能 ==========

  onAddMergeFile() {
    const currentCount = this.data.mergeFiles.length;
    if (currentCount >= 10) {
      wx.showToast({ title: "最多添加10个文件", icon: "none" });
      return;
    }

    wx.chooseMessageFile({
      count: 10 - currentCount,
      type: "file",
      extension: ["pdf"],
      success: (res) => {
        const tooLarge = res.tempFiles.find((file) => file.size > PDF_MAX_SIZE);
        if (tooLarge) {
          wx.showToast({ title: "单个文件不能超过20MB", icon: "none" });
          return;
        }

        const newFiles = res.tempFiles.map((f) => ({
          path: f.path,
          name: f.name,
          size: f.size,
          sizeText: formatSize(f.size),
          uploading: false,
          s3Key: null
        }));
        this.setData({
          mergeFiles: this.data.mergeFiles.concat(newFiles)
        });
      }
    });
  },

  onRemoveMergeFile(e) {
    const index = Number(e.currentTarget.dataset.index);
    const files = this.data.mergeFiles.slice();
    files.splice(index, 1);
    this.setData({ mergeFiles: files });
  },

  onMoveUp(e) {
    const index = Number(e.currentTarget.dataset.index);
    if (index === 0) return;
    const files = this.data.mergeFiles.slice();
    const temp = files[index - 1];
    files[index - 1] = files[index];
    files[index] = temp;
    this.setData({ mergeFiles: files });
  },

  onMoveDown(e) {
    const index = Number(e.currentTarget.dataset.index);
    const files = this.data.mergeFiles.slice();
    if (index >= files.length - 1) return;
    const temp = files[index + 1];
    files[index + 1] = files[index];
    files[index] = temp;
    this.setData({ mergeFiles: files });
  },

  onStartMerge() {
    const files = this.data.mergeFiles;
    if (files.length < 2) {
      wx.showToast({ title: "请至少添加2个PDF文件", icon: "none" });
      return;
    }
    if (this.data.mergeStatus) return;

    const totalSize = files.reduce((sum, file) => sum + Number(file.size || 0), 0);
    if (totalSize > MERGE_MAX_TOTAL_SIZE) {
      wx.showToast({ title: "合并文件总大小不能超过100MB", icon: "none" });
      return;
    }

    this.setData({ mergeStatus: "uploading", mergeProgress: 5, mergeUploading: true });

    // 依次上传每个文件
    const uploadPromises = files.map((file, index) => {
      return uploadFileToStorage({
        filePath: file.path,
        fileName: file.name,
        fileSize: file.size,
        type: "document",
        sourceFormat: "pdf",
        onProgress: (p) => {
          const baseProgress = (index / files.length) * 40;
          this.setData({ mergeProgress: Math.round(baseProgress + p / files.length) });
        }
      }).then((result) => {
        const nextFiles = this.data.mergeFiles.slice();
        nextFiles[index] = Object.assign({}, nextFiles[index], { s3Key: result.s3Key });
        this.setData({ mergeFiles: nextFiles });
        return result.s3Key;
      });
    });

    Promise.all(uploadPromises)
      .then((s3Keys) => {
        this.setData({ mergeProgress: 50 });
        return request({
          url: "/api/convert/create-job",
          method: "POST",
          data: {
            type: "document",
            inputS3Keys: s3Keys,
            sourceFormat: "pdf",
            targetFormat: "pdf",
            operation: "pdf_merge"
          }
        });
      })
      .then((jobResult) => {
        this.setData({
          mergeTaskId: jobResult.taskId,
          mergeStatus: "queued",
          mergeProgress: 55,
          mergeUploading: false
        });
        this.pollMergeStatus();
      })
      .catch((err) => {
        console.error("合并失败:", err);
        this.setData({ mergeStatus: null, mergeProgress: 0, mergeUploading: false });
        if (err.message !== "UNAUTHORIZED") {
          wx.showToast({ title: "合并失败，请重试", icon: "none" });
        }
      });
  },

  pollMergeStatus() {
    const taskId = this.data.mergeTaskId;
    if (!taskId) return;
    this.clearMergePollTimer();

    const poll = () => {
      request({ url: `/api/convert/status/${encodeURIComponent(taskId)}` })
        .then((status) => {
          this.setData({
            mergeStatus: status.status,
            mergeProgress: Number(status.progress || this.data.mergeProgress)
          });

          if (status.status === "completed") {
            this.clearMergePollTimer();
            this.setData({ mergeResult: status.result });
          } else if (status.status === "failed") {
            this.clearMergePollTimer();
            wx.showToast({ title: status.failedReason || "合并失败", icon: "none" });
          } else {
            this.mergePollTimer = setTimeout(poll, 1500);
          }
        })
        .catch(() => {
          this.mergePollTimer = setTimeout(poll, 2000);
        });
    };

    poll();
  },

  onDownloadMerge() {
    const result = this.data.mergeResult;
    if (!result || !result.downloadUrl) {
      wx.showToast({ title: "文件未准备好", icon: "none" });
      return;
    }
    wx.downloadFile({
      url: result.downloadUrl,
      success: (res) => {
        wx.openDocument({
          filePath: res.tempFilePath,
          fileType: "pdf"
        });
      },
      fail: () => {
        wx.showToast({ title: "下载失败", icon: "none" });
      }
    });
  },

  onResetMerge() {
    this.clearMergePollTimer();
    this.setData({
      mergeFiles: [],
      mergeTaskId: null,
      mergeStatus: null,
      mergeProgress: 0,
      mergeResult: null,
      mergeUploading: false
    });
  },

  clearSplitPollTimer() {
    if (this.splitPollTimer) {
      clearTimeout(this.splitPollTimer);
      this.splitPollTimer = null;
    }
  },

  clearMergePollTimer() {
    if (this.mergePollTimer) {
      clearTimeout(this.mergePollTimer);
      this.mergePollTimer = null;
    }
  },

  clearPollTimers() {
    this.clearSplitPollTimer();
    this.clearMergePollTimer();
  },

  formatSize
});
