const fs = require('fs');
const path = require('path');
const ffmpeg = require('fluent-ffmpeg');
const { v4: uuidv4 } = require('uuid');
const config = require('../config');

// 确保输出目录存在。
fs.mkdirSync(config.outputDir, { recursive: true });

// 使用 FFmpeg 将视频转换为 GIF，支持裁剪时长、分辨率和帧率参数。
function videoToGif(inputPath, options, onProgress) {
  const fileName = `${uuidv4()}.gif`;
  const outputPath = path.join(config.outputDir, fileName);
  const width = Number(options.width || 480);
  const fps = Number(options.fps || 12);

  return new Promise((resolve, reject) => {
    ffmpeg(inputPath)
      .setStartTime(Number(options.startTime || 0))
      .duration(Number(options.duration || 5))
      .outputOptions([
        '-vf',
        `fps=${fps},scale=${width}:-1:flags=lanczos`,
        '-loop',
        '0'
      ])
      .on('progress', (progress) => {
        if (typeof onProgress === 'function') {
          onProgress(Math.min(Math.round(progress.percent || 0), 99));
        }
      })
      .on('end', () => {
        resolve({
          outputPath,
          fileName
        });
      })
      .on('error', reject)
      .save(outputPath);
  });
}

module.exports = {
  videoToGif
};
