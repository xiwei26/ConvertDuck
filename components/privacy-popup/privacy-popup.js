Component({
  properties: {},
  data: {
    show: false
  },
  lifetimes: {
    attached() {
      if (wx.onNeedPrivacyAuthorization) {
        wx.onNeedPrivacyAuthorization((resolve) => {
          this.setData({
            show: true
          });
          this.resolvePrivacyAuthorization = resolve;
        });
      }
    }
  },
  methods: {
    openPrivacyContract() {
      wx.openPrivacyContract({
        fail: () => {
          wx.showToast({
            title: '打开协议失败，请稍后重试',
            icon: 'none'
          });
        }
      });
    },
    handleAgree() {
      this.setData({ show: false });
      if (typeof this.resolvePrivacyAuthorization === 'function') {
        this.resolvePrivacyAuthorization({
          buttonId: 'agree-btn',
          event: 'agree'
        });
      }
    },
    handleDisagree() {
      this.setData({ show: false });
      if (typeof this.resolvePrivacyAuthorization === 'function') {
        this.resolvePrivacyAuthorization({
          event: 'disagree'
        });
      }
    }
  }
});
