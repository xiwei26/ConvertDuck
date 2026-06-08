const { BASE_URL, request } = require("../../utils/request");
const { logUserAction } = require("../../utils/debug");
const auth = require("../../utils/auth");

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

    this.uploadToServer();
  },

  fileName() {
    const parts = String(this.data.videoPath || "").split("/");
    return parts[parts.length - 1] || "video.mp4";
  },

  // 视频上传到服务器 → 服务器先审核 → 审核通过后上传到 MinIO → 分发 Worker
  async uploadToServer() {
    this.setData({
      uploading: true,
      progress: 0,
      progressText: "正在上传到服务器...",
      taskId: ""
    });

    try {
      // 确保已登录
      if (!auth.getToken()) {
        await auth.login();
      }

      const token = auth.getToken();
      const fileName = this.fileName();

      // 创建上传任务
      const uploadTask = wx.uploadFile({
        url: `${BASE_URL}/api/convert/upload`,
        filePath: this.data.videoPath,
        name: "file",
        header: {
          Authorization: `Bearer ${token}`
        },
        formData: {
          type: "video",
          targetFormat: "gif",
          duration: String(Number(this.data.duration) || 5),
          startTime: "0",
          width: "480",
          fps: "24",
          fileName: fileName
        },
        success: (res) => {
          let data;
          try {
            data = JSON.parse(res.data);
          } catch {
            throw new Error("服务器响应异常");
          }

          if (res.statusCode !== 202) {
            throw new Error((data && data.message) || "上传失败");
          }

          const taskId = data.taskId;
          if (!taskId) {
            throw new Error("任务创建失败");
          }

          this.setData({
            taskId,
            progress: 85,
            progressText: "上传完成，等待审核与处理"
          });
          this.pollProgress(taskId);
        },
        fail: (err) => {
          console.error("video upload failed", err);
          wx.showToast({ title: err.errMsg || "上传失败", icon: "none" });
          this.setData({ uploading: false, progressText: "" });
        }
      });

      // 监听上传进度
      uploadTask.onProgressUpdate((res) => {
        this.setData({
          progress: Math.min(Math.round(res.progress * 0.80), 80),
          progressText: `上传中 ${res.progress}%`
        });
      });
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
            wx.showToast({ title: task.failedReason || "转换失败", icon: "none" });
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
