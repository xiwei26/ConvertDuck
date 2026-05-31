const { BASE_URL, request } = require("../../utils/request");

Page({
  data: {
    videoPath: "",
    duration: 10,
    resolutionIndex: 1,
    frameRateIndex: 1,
    resolutions: ["480p", "720p", "1080p"],
    frameRates: [15, 24, 30],
    uploading: false,
    taskId: "",
    progress: 0,
    pollTimer: null
  },

  onUnload() {
    this.clearPollTimer();
  },

  chooseVideo() {
    wx.chooseMedia({
      count: 1,
      mediaType: ["video"],
      sourceType: ["album", "camera"],
      maxDuration: 10,
      success: (res) => {
        const file = res.tempFiles[0];
        this.setData({
          videoPath: file.tempFilePath,
          duration: Math.min(Math.ceil(file.duration || 10), 10)
        });
      }
    });
  },

  onDurationChange(event) {
    this.setData({ duration: Math.min(event.detail.value, 10) });
  },

  onResolutionChange(event) {
    this.setData({ resolutionIndex: Number(event.detail.value) });
  },

  onFrameRateChange(event) {
    this.setData({ frameRateIndex: Number(event.detail.value) });
  },

  startUpload() {
    if (!this.data.videoPath) {
      wx.showToast({ title: "请先选择视频", icon: "none" });
      return;
    }

    const token = wx.getStorageSync("token");
    this.setData({ uploading: true, progress: 0, taskId: "" });

    // 视频文件较大，使用 uploadFile 传给后端创建转换任务。
    const resolutionMap = { "480p": 480, "720p": 720, "1080p": 1080 };
    const resolution = this.data.resolutions[this.data.resolutionIndex];
    wx.uploadFile({
      url: `${BASE_URL}/api/convert/upload`,
      filePath: this.data.videoPath,
      name: "file",
      formData: {
        type: "video",
        targetFormat: "gif",
        duration: String(this.data.duration),
        startTime: "0",
        width: String(resolutionMap[resolution] || 480),
        fps: String(this.data.frameRates[this.data.frameRateIndex])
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
          wx.showToast({ title: "任务创建失败", icon: "none" });
          return;
        }
        this.setData({ taskId, progress: 5 });
        this.pollProgress(taskId);
      },
      fail: () => {
        wx.showToast({ title: "上传失败", icon: "none" });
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
          this.setData({ progress });

          if (task.status === "completed") {
            this.clearPollTimer();
            const downloadUrl = `${BASE_URL}/api/convert/download/${taskId}`;
            wx.navigateTo({
              url: `/pages/result/result?type=video&format=gif&url=${encodeURIComponent(downloadUrl)}`
            });
            return;
          }

          if (task.status === "failed") {
            this.clearPollTimer();
            wx.showToast({ title: "转换失败", icon: "none" });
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
  }
});
