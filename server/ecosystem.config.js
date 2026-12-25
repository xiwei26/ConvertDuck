// 两个进程共用 server/.env 和本机临时目录，分别启动和重启。
const common = {
  cwd: __dirname,
  exec_mode: 'fork',
  instances: 1,
  env: { NODE_ENV: 'production' }
};

module.exports = {
  apps: [
    { ...common, name: 'convertduck-api', script: './src/app.js' },
    {
      ...common,
      name: 'convertduck-worker',
      script: './src/workers/convertWorker.js',
      // 预留当前任务的 180 秒超时和连接关闭时间。
      kill_timeout: 190000
    }
  ]
};
