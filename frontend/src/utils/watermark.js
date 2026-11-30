/**
 * Client-side Canvas GPS + IST Timestamp Watermark Utility
 * - Formats capture metadata in Asia/Kolkata (IST) while preserving UTC ISO timestamp
 * - Renders a semi-transparent dark badge in the bottom-left corner without distorting aspect ratio
 */

export function formatWatermarkLines({
  capturedAtIso,
  latitude = null,
  longitude = null,
  accuracy = null,
  source = 'DEVICE GPS',
} = {}) {
  const dt = capturedAtIso ? new Date(capturedAtIso) : new Date();
  const validDate = Number.isNaN(dt.getTime()) ? new Date() : dt;

  const datePart = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Kolkata',
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  })
    .format(validDate)
    .toUpperCase();

  const timePart = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Kolkata',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: true,
  })
    .format(validDate)
    .toUpperCase();

  const hasCoords =
    latitude !== null &&
    latitude !== undefined &&
    longitude !== null &&
    longitude !== undefined &&
    !Number.isNaN(Number(latitude)) &&
    !Number.isNaN(Number(longitude));

  const lines = [
    `CAPTURED: ${datePart}`,
    `TIME: ${timePart} IST`,
  ];

  if (hasCoords) {
    lines.push(`LAT: ${Number(latitude).toFixed(6)}`);
    lines.push(`LONG: ${Number(longitude).toFixed(6)}`);
    if (accuracy !== null && accuracy !== undefined && !Number.isNaN(Number(accuracy))) {
      lines.push(`GPS ACCURACY: ±${Math.round(Number(accuracy))} METERS`);
    }
    lines.push(`SOURCE: ${source || 'DEVICE GPS'}`);
  } else {
    lines.push('GPS: UNAVAILABLE AT CAPTURE');
    lines.push('SOURCE: DEVICE CAMERA (NO GPS)');
  }

  return lines;
}

/**
 * Render video frame or image onto an offscreen canvas with the metadata watermark,
 * returning { blob, file, previewUrl, width, height }.
 */
export async function captureAndWatermarkFromVideo(videoEl, metadata, filenamePrefix = 'camera_capture') {
  const width = videoEl?.videoWidth || 1280;
  const height = videoEl?.videoHeight || 720;

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');

  // Preserve original orientation & aspect ratio
  ctx.drawImage(videoEl, 0, 0, width, height);

  const lines = formatWatermarkLines(metadata);
  const fontSize = Math.max(13, Math.round(width * 0.017));
  const lineHeight = Math.round(fontSize * 1.38);
  const padX = Math.round(fontSize * 0.85);
  const padY = Math.round(fontSize * 0.65);

  ctx.font = `600 ${fontSize}px ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace`;
  let maxTextWidth = 0;
  for (const line of lines) {
    const w = ctx.measureText(line).width;
    if (w > maxTextWidth) maxTextWidth = w;
  }

  const boxWidth = Math.min(width - 24, Math.round(maxTextWidth + padX * 2));
  const boxHeight = Math.round(lines.length * lineHeight + padY * 2);
  const boxX = 12;
  const boxY = Math.max(12, height - boxHeight - 12);

  // Semi-transparent dark background
  ctx.fillStyle = 'rgba(17, 24, 21, 0.74)';
  ctx.fillRect(boxX, boxY, boxWidth, boxHeight);

  // Subtle accent border
  ctx.strokeStyle = 'rgba(197, 154, 82, 0.7)';
  ctx.lineWidth = 1.5;
  ctx.strokeRect(boxX, boxY, boxWidth, boxHeight);

  // Readable white text
  ctx.fillStyle = '#FFFFFF';
  ctx.textBaseline = 'top';
  lines.forEach((line, idx) => {
    ctx.fillText(line, boxX + padX, boxY + padY + idx * lineHeight, boxWidth - padX * 2);
  });

  const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.92));
  const safeName = `${filenamePrefix}_${Date.now()}.jpg`;
  const file = new File([blob], safeName, { type: 'image/jpeg' });
  const previewUrl = URL.createObjectURL(blob);

  return { blob, file, previewUrl, width, height, lines };
}
