const { BASE_URL, request } = require("../../utils/request");

const CHUNK_SIZE = 1024 * 1024; // 1MB per chunk, safe under 2MB limit

Page({
  data: {
    videoPath: "",
    videoSize: 0,
    duration: 10,
    resolutionIndex: 1,
    frameRateIndex: 1,
    resolutions: ["480p", "720p", "1080p"],
    frameRates: [15, 24, 30],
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
    wx.chooseMedia({
      count: 1,
      mediaType: ["video"],
      sourceType: ["album", "camera"],
      maxDuration: 10,
      success: (res) => {
        const file = res.tempFiles[0];
        this.setData({
          videoPath: file.tempFilePath,
          videoSize: file.size || 0,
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

    const fs = wx.getFileSystemManager();
    const stat = fs.statSync(this.data.videoPath);
    const fileSize = stat.size;

    if (fileSize <= 1.8 * 1024 * 1024) {
      this.directUpload();
    } else {
      this.chunkedUpload(fileSize);
    }
  },

  // 小文件直接上传（原有逻辑）
  directUpload() {
    const token = wx.getStorageSync("token");
    this.setData({ uploading: true, progress: 0, progressText: "上传中...", taskId: "" });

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
          wx.showToast({ title: data.message || "任务创建失败", icon: "none" });
          return;
        }
        this.setData({ taskId, progress: 50, progressText: "上传完成，等待处理" });
        this.pollProgress(taskId);
      },
      fail: (err) => {
        wx.showToast({ title: err.errMsg === "request:fail timeout" ? "上传超时" : "上传失败", icon: "none" });
      },
      complete: () => {
        this.setData({ uploading: false });
      }
    });
  },

  // 大文件分片上传
  async chunkedUpload(fileSize) {
    const token = wx.getStorageSync("token");
    const fs = wx.getFileSystemManager();

    this.setData({ uploading: true, progress: 0, progressText: "准备上传...", taskId: "" });

    const resolutionMap = { "480p": 480, "720p": 720, "1080p": 1080 };
    const resolution = this.data.resolutions[this.data.resolutionIndex];
    const baseFormData = {
      type: "video",
      targetFormat: "gif",
      duration: String(this.data.duration),
      startTime: "0",
      width: String(resolutionMap[resolution] || 480),
      fps: String(this.data.frameRates[this.data.frameRateIndex])
    };

    try {
      // 读取整个文件
      const arrayBuffer = fs.readFileSync(this.data.videoPath);
      const bytes = new Uint8Array(arrayBuffer);
      const totalChunks = Math.ceil(bytes.length / CHUNK_SIZE);
      const fileId = Date.now().toString(36) + Math.random().toString(36).substr(2, 8).toUpperCase();

      // 逐片上传
      for (let i = 0; i < totalChunks; i++) {
        this.setData({ progressText: `上传分片 ${i + 1}/${totalChunks}` });

        const start = i * CHUNK_SIZE;
        const end = Math.min(start + CHUNK_SIZE, bytes.length);
        const chunkBytes = bytes.slice(start, end);

        // 将分片写入临时文件
        const chunkPath = `${wx.env.USER_DATA_PATH}/chunk_${fileId}_${i}`;
        fs.writeFileSync(chunkPath, chunkBytes.buffer);

        // 上传单个分片
        await new Promise((resolve, reject) => {
          wx.uploadFile({
            url: `${BASE_URL}/api/convert/upload-chunk`,
            filePath: chunkPath,
            name: "file",
            formData: {
              ...baseFormData,
              fileId,
              chunkIndex: String(i),
              totalChunks: String(totalChunks)
            },
            header: {
              Authorization: token ? `Bearer ${token}` : ""
            },
            success: (res) => {
              // 尝试删除临时分片文件
              try { fs.unlinkSync(chunkPath); } catch (e) { /* ignore */ }
              if (res.statusCode >= 200 && res.statusCode < 300) {
                resolve(res);
              } else {
                let errMsg = "上传失败";
                try { errMsg = JSON.parse(res.data).message || errMsg; } catch (e) { /* ignore */ }
                reject(new Error(errMsg));
              }
            },
            fail: reject
          });
        });

        // 上传进度：分片阶段占 80%
        const progress = Math.round((i + 1) / totalChunks * 80);
        this.setData({ progress });
      }

      // 合并分片
      this.setData({ progressText: "合并文件中...", progress: 82 });

      const mergeResult = await new Promise((resolve, reject) => {
        wx.request({
          url: `${BASE_URL}/api/convert/upload-merge`,
          method: "POST",
          header: {
            Authorization: token ? `Bearer ${token}` : "",
            "Content-Type": "application/json"
          },
          data: {
            ...baseFormData,
            fileId,
            totalChunks,
            originalName: this.data.videoPath.split('/').pop() || 'video.mp4'
          },
          success: (res) => {
            if (res.statusCode >= 200 && res.statusCode < 300) {
              resolve(res.data);
            } else {
              reject(new Error((res.data && res.data.message) || "合并失败"));
            }
          },
          fail: reject
        });
      });

      const taskId = mergeResult.taskId || (mergeResult.data && mergeResult.data.taskId);
      if (!taskId) {
        throw new Error(mergeResult.message || "任务创建失败");
      }

      this.setData({ taskId, progress: 85, progressText: "上传完成，等待处理" });
      this.pollProgress(taskId);
    } catch (err) {
      wx.showToast({ title: err.message || "上传失败", icon: "none" });
      this.setData({ uploading: false, progressText: "" });
    }
  },

  pollProgress(taskId) {
    this.clearPollTimer();
    const run = () => {
      request({ url: `/api/convert/status/${taskId}` })
        .then((data) => {
          const task = data.data || data;
          const progress = Number(task.progress || 0);
          this.setData({ progress: 85 + Math.round(progress * 0.15), progressText: progress < 100 ? `转换中 ${progress}%` : "转换完成" });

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
  }
});
