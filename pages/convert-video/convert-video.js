const { BASE_URL, request } = require("../../utils/request");
const { uploadAndCreateConvertJob, inferMimeType } = require("../../utils/storageUpload");
const { logUserAction } = require("../../utils/debug");

Page({
  data: {
    videoPath: "",
    videoSize: 0,
    duration: 10,
    maxDuration: 10,
    uploading: false,
    progress: 0,
    progressText: "",
    taskId: "",
    pollTimer: null
  },

  onUnload() {
    this.clearPollTimer();
  },

  chooseVideo() {
    logUserAction("convert-video.chooseVideo");
    wx.chooseMedia({
      count: 1,
      mediaType: ["video"],
      sourceType: ["album", "camera"],
      maxDuration: 10,
      success: (res) => {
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
    logUserAction("convert-video.startUpload", {
      hasVideo: Boolean(this.data.videoPath),
      videoSize: this.data.videoSize,
      duration: this.data.duration
    });

    if (!this.data.videoPath) {
      wx.showToast({ title: "请先选择视频", icon: "none" });
      return;
    }

    const fs = wx.getFileSystemManager();
    const stat = fs.statSync(this.data.videoPath);
    this.uploadAndCreateJob(stat.size);
  },

  fileName() {
    const parts = String(this.data.videoPath || "").split("/");
    return parts[parts.length - 1] || "video.mp4";
  },

  async uploadAndCreateJob(fileSize) {
    const fileName = this.fileName();

    this.setData({
      uploading: true,
      progress: 0,
      progressText: "准备上传...",
      taskId: ""
    });

    try {
      const job = await uploadAndCreateConvertJob({
        type: "video",
        filePath: this.data.videoPath,
        fileName,
        fileSize,
        mimeType: inferMimeType(fileName, "video"),
        targetFormat: "gif",
        duration: Number(this.data.duration),
        startTime: 0,
        width: 480,
        fps: 24,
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
      console.error("video upload failed", err);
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
              url: `/pages/result/result?type=video&format=gif&url=${encodeURIComponent(downloadUrl)}`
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
  }
});
