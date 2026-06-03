const { BASE_URL, request } = require("../../utils/request");
const { logUserAction } = require("../../utils/debug");

const CHUNK_SIZE = 1024 * 1024; // 1MB per chunk, safe under 2MB limit

Page({
  data: {
    videoPath: "",
    videoSize: 0,
    duration: 10,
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

    wx.uploadFile({
      url: `${BASE_URL}/api/convert/upload`,
      filePath: this.data.videoPath,
      name: "file",
      timeout: 120000,
      formData: {
        type: "video",
        targetFormat: "gif",
        duration: String(this.data.duration),
        startTime: "0",
        width: "480",
        fps: "24"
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

  // 大文件分片上传
  async chunkedUpload(fileSize) {
    const token = wx.getStorageSync("token");
    const fs = wx.getFileSystemManager();

    this.setData({ uploading: true, progress: 0, progressText: "准备上传...", taskId: "" });

    const baseFormData = {
      type: "video",
      targetFormat: "gif",
      duration: String(this.data.duration),
      startTime: "0",
      width: "480",
      fps: "24"
    };

    let persistentPath = "";
    try {
      const totalChunks = Math.ceil(fileSize / CHUNK_SIZE);
      const fileId = Date.now().toString(36) + Math.random().toString(36).substr(2, 8).toUpperCase();

      // 将 chooseMedia 返回的临时文件复制到持久目录，防止中途被系统清理
      persistentPath = `${wx.env.USER_DATA_PATH}/upload_${fileId}`;
      fs.copyFileSync(this.data.videoPath, persistentPath);

      // 逐片上传
      for (let i = 0; i < totalChunks; i++) {
        this.setData({ progressText: `上传分片 ${i + 1}/${totalChunks}` });

        const start = i * CHUNK_SIZE;
        const length = Math.min(CHUNK_SIZE, fileSize - start);
        const chunkResult = await this.readChunk(fs, persistentPath, start, length);

        const chunkPath = `${wx.env.USER_DATA_PATH}/chunk_${fileId}_${i}`;
        fs.writeFileSync(chunkPath, chunkResult.data);

        // 上传单个分片
        await new Promise((resolve, reject) => {
          wx.uploadFile({
            url: `${BASE_URL}/api/convert/upload-chunk`,
            filePath: chunkPath,
            name: "file",
            timeout: 120000,
            formData: {
              type: baseFormData.type,
              targetFormat: baseFormData.targetFormat,
              duration: baseFormData.duration,
              startTime: baseFormData.startTime,
              width: baseFormData.width,
              fps: baseFormData.fps,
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
            fail: (error) => {
              console.error("video chunk upload failed", error);
              reject(error);
            }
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
            type: baseFormData.type,
            targetFormat: baseFormData.targetFormat,
            duration: baseFormData.duration,
            startTime: baseFormData.startTime,
            width: baseFormData.width,
            fps: baseFormData.fps,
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
          fail: (error) => {
            console.error("video chunk merge failed", error);
            reject(error);
          }
        });
      });

      const taskId = mergeResult.taskId || (mergeResult.data && mergeResult.data.taskId);
      if (!taskId) {
        throw new Error(mergeResult.message || "任务创建失败");
      }

      this.setData({ taskId, progress: 85, progressText: "上传完成，等待处理" });
      this.pollProgress(taskId);
    } catch (err) {
      console.error("video upload failed", err);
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
