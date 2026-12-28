const { stopPolling, watchJob } = require("../../utils/jobProgress");
const { logUserAction } = require("../../utils/debug");
const { uploadWithLogin } = require("../../utils/auth");

Page({
  data: {
    videoPath: "",
    videoSize: 0,
    duration: 10,
    maxDuration: 10,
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
    if (this._uploadTask) this._uploadTask.abort();
    stopPolling(this);
  },

  chooseVideo() {
    if (this.data.uploading) return;
    logUserAction("convert-video.chooseVideo");
    wx.chooseMedia({
      count: 1,
      mediaType: ["video"],
      sourceType: ["album", "camera"],
      maxDuration: 10,
      success: (res) => {
        if (this._unloaded || this.data.uploading) return;
        const file = res.tempFiles[0];
        const realDuration = Math.min(Math.ceil(file.duration || 10), 10);
        this.setData({
          videoPath: file.tempFilePath,
          videoSize: file.size || 0,
          maxDuration: realDuration,
          duration: realDuration
        });
      }
    });
  },

  onDurationChange(event) {
    this.setData({ duration: Math.min(event.detail.value, this.data.maxDuration) });
  },

  startUpload() {
    if (this.data.uploading) return;
    logUserAction("convert-video.startUpload", {
      hasVideo: Boolean(this.data.videoPath),
      videoSize: this.data.videoSize,
      duration: this.data.duration
    });

    if (!this.data.videoPath) {
      wx.showToast({ title: "请先选择视频", icon: "none" });
      return;
    }

    return this.uploadToServer();
  },

  fileName() {
    const parts = String(this.data.videoPath || "").split("/");
    return parts[parts.length - 1] || "video.mp4";
  },

  // 视频必须经过 API 的审核提交流程，不能直接改成文档的对象存储直传。
  async uploadToServer() {
    this.setData({
      uploading: true,
      progress: 0,
      progressText: "正在上传到服务器...",
      taskId: ""
    });

    try {
      const data = await uploadWithLogin({
        url: "/api/convert/upload",
        filePath: this.data.videoPath,
        timeout: 180000,
        formData: {
          type: "video",
          targetFormat: "gif",
          duration: String(Number(this.data.duration) || 5),
          startTime: "0",
          width: "480",
          fps: "24",
          fileName: this.fileName()
        },
        onTask: (task) => {
          if (this._unloaded) return task.abort();
          this._uploadTask = task;
          task.onProgressUpdate(({ progress }) => {
            if (this._unloaded || task !== this._uploadTask) return;
            const value = Math.min(Math.round(progress * 0.8), 80);
            if (this.data.progress !== value) this.setData({ progress: value, progressText: `上传中 ${progress}%` });
          });
        }
      });
      if (this._unloaded) return;
      if (!data || !data.taskId) throw new Error("任务创建失败，请重试");
      this.setData({ taskId: data.taskId, progress: 85, progressText: "上传完成，等待审核与处理" });
      this.pollProgress(data.taskId);
    } catch (err) {
      if (this._unloaded) return;
      wx.showToast({ title: err.message || "上传失败，请重试", icon: "none" });
      this.setData({ uploading: false, progressText: "" });
    } finally {
      this._uploadTask = null;
    }
  },

  pollProgress(taskId) {
    return watchJob(this, taskId, "video", "gif", {
      videoPath: "", videoSize: 0, duration: 10, maxDuration: 10
    });
  }
});
