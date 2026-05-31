// app.js
App({
  onLaunch() {
    // 微信隐私协议授权监听（基础库 2.32.3+）
    if (wx.onNeedPrivacyAuthorization) {
      wx.onNeedPrivacyAuthorization((resolve) => {
        wx.showModal({
          title: '隐私协议',
          content: '为了正常提供登录和数据服务，需要您同意我们的隐私协议。',
          confirmText: '同意',
          cancelText: '拒绝',
          success: (res) => {
            resolve({
              buttonId: res.confirm ? 'agree-btn' : 'disagree-btn'
            });
          }
        });
      });
    }
  }
});
