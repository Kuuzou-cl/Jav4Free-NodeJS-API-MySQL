// Face detection with YuNet (MIT licence, github.com/opencv/opencv_zoo), on the WebAssembly build
// of onnxruntime.
const fs = require('fs');
const path = require('path');
const ort = require('onnxruntime-web');
const sharp = require('sharp');

const MODEL = path.join(__dirname, 'models', 'face_detection_yunet_2023mar.onnx');
const SIZE = 640; // the model's fixed input
const STRIDES = [8, 16, 32];
const MAX_OVERLAP = 0.3;

let session;

function overlap(a, b) {
  const w = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x);
  const h = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y);
  if (w <= 0 || h <= 0) return 0;
  return (w * h) / (a.width * a.height + b.width * b.height - w * h);
}

/**
 * Faces of an image, best score first, as { x, y, width, height, tilt, score }
 * in its pixels; `tilt` is the angle of the eyes in degrees.
 */
async function detectFaces(image, minScore = 0.6) {
  session ??= ort.InferenceSession.create(fs.readFileSync(MODEL));
  const { width, height } = await sharp(image).metadata();
  const scale = SIZE / Math.max(width, height);
  const { data } = await sharp(image)
    .toColourspace('srgb').removeAlpha()
    .resize(Math.max(1, Math.round(width * scale)), Math.max(1, Math.round(height * scale)), { fit: 'fill' })
    .extend({ right: SIZE - Math.round(width * scale), bottom: SIZE - Math.round(height * scale), background: '#000' })
    .raw().toBuffer({ resolveWithObject: true });

  // Planes in BGR order, values 0-255.
  const pixels = SIZE * SIZE;
  const input = new Float32Array(3 * pixels);
  for (let i = 0; i < pixels; i++) {
    input[i] = data[i * 3 + 2];
    input[pixels + i] = data[i * 3 + 1];
    input[2 * pixels + i] = data[i * 3];
  }
  const out = await (await session).run({ input: new ort.Tensor('float32', input, [1, 3, SIZE, SIZE]) });

  const faces = [];
  for (const stride of STRIDES) {
    const cols = SIZE / stride;
    const cls = out[`cls_${stride}`].data;
    const obj = out[`obj_${stride}`].data;
    const box = out[`bbox_${stride}`].data;
    const points = out[`kps_${stride}`].data; // x, y of the right eye, the left one, nose and mouth
    for (let i = 0; i < cls.length; i++) {
      const score = Math.sqrt(cls[i] * obj[i]);
      if (score < minScore) continue;
      const w = Math.exp(box[i * 4 + 2]) * stride / scale;
      const h = Math.exp(box[i * 4 + 3]) * stride / scale;
      const cx = (i % cols + box[i * 4]) * stride / scale;
      const cy = (Math.floor(i / cols) + box[i * 4 + 1]) * stride / scale;
      const p = i * 10;
      const tilt = Math.atan2(points[p + 3] - points[p + 1], points[p + 2] - points[p]) * 180 / Math.PI;
      faces.push({ x: cx - w / 2, y: cy - h / 2, width: w, height: h, tilt, score });
    }
  }
  faces.sort((a, b) => b.score - a.score);
  return faces.filter((face, i) => !faces.slice(0, i).some(better => overlap(face, better) > MAX_OVERLAP));
}

module.exports = { detectFaces };
