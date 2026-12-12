export function pcmToWav(pcm: Buffer, sampleRate = 24000, channels = 1, bitsPerSample = 16): Buffer {
  const h = Buffer.alloc(44);
  const byteRate = (sampleRate * channels * bitsPerSample) / 8;
  h.write('RIFF', 0, 'ascii');
  h.writeUInt32LE(36 + pcm.length, 4);
  h.write('WAVE', 8, 'ascii');
  h.write('fmt ', 12, 'ascii');
  h.writeUInt32LE(16, 16);
  h.writeUInt16LE(1, 20);
  h.writeUInt16LE(channels, 22);
  h.writeUInt32LE(sampleRate, 24);
  h.writeUInt32LE(byteRate, 28);
  h.writeUInt16LE((channels * bitsPerSample) / 8, 32);
  h.writeUInt16LE(bitsPerSample, 34);
  h.write('data', 36, 'ascii');
  h.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([h, pcm]);
}

const isWav = (b: Buffer) => b.length >= 12 && b.toString('ascii', 0, 4) === 'RIFF' && b.toString('ascii', 8, 12) === 'WAVE';

/** 헤더 없는 PCM(24kHz mono 16bit)이면 WAV로 감싼다 */
export function ensureWav(buf: Buffer): Buffer {
  return isWav(buf) ? buf : pcmToWav(buf);
}

export function wavDurationSec(wav: Buffer): number {
  if (!isWav(wav)) throw new Error('WAV 파일이 아닙니다.');
  let byteRate = 0;
  let off = 12;
  while (off + 8 <= wav.length) {
    const id = wav.toString('ascii', off, off + 4);
    let size = wav.readUInt32LE(off + 4);
    if (id === 'fmt ') byteRate = wav.readUInt32LE(off + 16);
    if (id === 'data') {
      if (!byteRate) break;
      // 스트리밍 응답은 data 크기를 0xFFFFFFFF 등으로 둘 수 있어 실제 남은 길이로 제한
      size = Math.min(size, wav.length - off - 8);
      return size / byteRate;
    }
    off += 8 + size + (size % 2);
  }
  throw new Error('WAV에서 fmt/data 청크를 찾지 못했습니다.');
}
