// 只读单机自检。/health 仅表示 HTTP 服务可达，不能证明有 Worker 正在消费。
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const config = require('../config');
const execFileAsync = promisify(execFile);

function isLocal(host) {
  return ['127.0.0.1', 'localhost', '::1', '[::1]', '::ffff:127.0.0.1'].includes(host);
}

function checkLocalAddresses() {
  const hosts = {
    API_HOST: config.apiHost,
    DB_HOST: config.db.host,
    REDIS_URL: new URL(config.redisUrl).hostname,
    S3_INTERNAL_ENDPOINT: new URL(config.s3.internalEndpoint).hostname
  };
  const remote = Object.keys(hosts).filter((key) => !isLocal(hosts[key]));
  if (remote.length) {
    console.error(`请先将以下服务改为本机地址：${remote.join('、')}（存储默认使用 S3_ENDPOINT）`);
    return false;
  }
  return true;
}

async function check(label, verify) {
  try {
    await verify();
    console.log(`通过  ${label}`);
  } catch {
    // 连接异常中可能包含凭据，不打印原始异常。
    console.error(`失败  ${label}`);
    process.exitCode = 1;
  }
}

// 转换程序按功能使用。缺少某个程序时说明影响范围，仍检查其他服务。
async function checkConverter(command, flag, feature) {
  const executable = command === 'ffmpeg' && process.env.FFMPEG_PATH
    ? process.env.FFMPEG_PATH : command;
  try {
    await execFileAsync(executable, [flag], { timeout: 5000, windowsHide: true });
    console.log(`通过  ${command}`);
  } catch {
    console.warn(`警告  无法执行 ${command}（${feature}），请检查安装路径`);
  }
}

async function main() {
  if (!checkLocalAddresses()) {
    process.exitCode = 1;
    return;
  }
  const knex = require('../models/knex');
  const { queues } = require('../services/convertQueues');
  const { checkBucket } = require('../services/storage');
  const host = config.apiHost === '::1' ? '[::1]' : config.apiHost;
  try {
    await Promise.all([
      checkConverter('libreoffice', '--version', '文档转 PDF'),
      checkConverter('pdftoppm', '-v', 'PDF 转图片'),
      checkConverter('pdftotext', '-v', 'PDF 文本提取'),
      checkConverter('ffmpeg', '-version', '视频转 GIF'),
      check('API /health', async () => {
        const res = await fetch(`http://${host}:${config.port}/health`, { redirect: 'error' });
        if (!res.ok || !(await res.json()).ok) throw new Error();
      }),
      check('MySQL 用户表与转换记录表', async () => {
        await knex('users').select('id').limit(0);
        await knex('conversion_history').select('id', 'output_key', 'output_filename').limit(0);
      }),
      check('本机对象存储与存储桶', checkBucket),
      check('Redis', () => queues.document.client.ping()),
      ...Object.values(queues).map((queue) => check(`本机 Worker ${queue.name}`, async () => {
        const workers = await queue.getWorkers();
        // CLIENT LIST 跨库返回连接，排除旧节点和其他 Redis 库中的同名队列。
        const local = workers?.some(({ addr, db }) =>
          addr && isLocal(addr.slice(0, addr.lastIndexOf(':'))) && Number(db) === Number(queue.client.options.db)
        );
        if (!local || await queue.isPaused()) throw new Error();
      }))
    ]);
  } finally {
    await Promise.all([knex.destroy(), ...Object.values(queues).map((queue) => queue.close())]);
  }
}

// Redis 断开时 Bull 会自动重连，命令行检查不能一直等待。
setTimeout(() => {
  console.error('自检超时，请检查未通过的服务及本机连接配置');
  process.exit(1);
}, 15000).unref();

main().catch(() => {
  console.error('单机自检失败，请检查 server/.env 和服务状态');
  process.exitCode = 1;
});
