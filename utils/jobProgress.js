const { BASE_URL, request } = require("./request");

function stopPolling(page) {
  clearTimeout(page._pollTimer);
  page._pollTimer = null;
  page._pollVersion = (page._pollVersion || 0) + 1;
}

// 任务详情可能晚于页面隐藏或新轮询返回，只有当前一轮可以更新页面和跳转。
function watchJob(page, taskId, type, format, reset = {}) {
  stopPolling(page);
  if (page._hidden || page._unloaded) return;
  const version = page._pollVersion;
  const id = encodeURIComponent(taskId);
  const finished = { uploading: false, progress: 0, progressText: "", taskId: "" };

  async function poll() {
    let data;
    try {
      data = await request({ url: `/api/convert/status/${id}` });
    } catch (error) {
      if (version === page._pollVersion) page.setData(finished);
      return;
    }
    if (version !== page._pollVersion) return;
    const task = data.data || data;
    if (task.status === "completed") {
      page.setData({ ...finished, ...reset });
      const download = `${BASE_URL}/api/convert/download/${id}`;
      const output = /\.zip$/i.test(task.result && task.result.fileName) ? "zip" : format;
      wx.navigateTo({
        url: `/pages/result/result?type=${type}&format=${output}&url=${encodeURIComponent(download)}`,
        fail: () => wx.showToast({ title: "请在历史记录中打开结果", icon: "none" })
      });
      return;
    }
    if (task.status === "failed") {
      page.setData(finished);
      const large = task.failedReason === "转换结果过大，请先用 PDF 分页工具拆分后再试";
      wx.showToast({ title: large ? "文件过大，请先分页再试" : "转换失败，请检查文件后重试", icon: "none" });
      return;
    }

    const progress = Math.min(99, 85 + Math.round(Number(task.progress || 0) * 0.15));
    if (progress !== page.data.progress || page.data.progressText !== `转换中 ${progress}%`) {
      page.setData({ progress, progressText: `转换中 ${progress}%` });
    }
    page._pollTimer = setTimeout(poll, 1500);
  }

  return poll();
}

module.exports = { stopPolling, watchJob };
