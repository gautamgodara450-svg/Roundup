import ReactNativeBlobUtil from 'react-native-blob-util';

export type ChatTone = 'send' | 'receive';

const SAMPLE_RATE = 22_050;
const TONE_AMPLITUDE = 31_500;
const BASE64_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
const toneUris: Partial<Record<ChatTone, Promise<string>>> = {};

function encodeBase64(bytes: Uint8Array) {
  let output = '';
  for (let index = 0; index < bytes.length; index += 3) {
    const first = bytes[index];
    const second = bytes[index + 1] || 0;
    const third = bytes[index + 2] || 0;
    output += BASE64_ALPHABET[Math.floor(first / 4)];
    output += BASE64_ALPHABET[(first % 4) * 16 + Math.floor(second / 16)];
    output += index + 1 < bytes.length
      ? BASE64_ALPHABET[(second % 16) * 4 + Math.floor(third / 64)]
      : '=';
    output += index + 2 < bytes.length ? BASE64_ALPHABET[third % 64] : '=';
  }
  return output;
}

function makeToneWav(kind: ChatTone) {
  const duration = kind === 'send' ? 0.12 : 0.19;
  const sampleCount = Math.round(SAMPLE_RATE * duration);
  const dataLength = sampleCount * 2;
  const bytes = new Uint8Array(44 + dataLength);
  const view = new DataView(bytes.buffer);
  const writeText = (offset: number, value: string) => {
    for (let index = 0; index < value.length; index += 1) bytes[offset + index] = value.charCodeAt(index);
  };

  writeText(0, 'RIFF');
  view.setUint32(4, 36 + dataLength, true);
  writeText(8, 'WAVE');
  writeText(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, SAMPLE_RATE, true);
  view.setUint32(28, SAMPLE_RATE * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeText(36, 'data');
  view.setUint32(40, dataLength, true);

  for (let index = 0; index < sampleCount; index += 1) {
    const time = index / SAMPLE_RATE;
    const frequency = kind === 'send' ? 720 : time < 0.07 ? 620 : 800;
    const attack = Math.min(1, time / 0.002);
    // Keep the tone near its peak longer for higher perceived loudness without clipping.
    const decay = Math.pow(Math.max(0, 1 - time / duration), 0.3);
    const wave = Math.sin(2 * Math.PI * frequency * time)
      + 0.18 * Math.sin(4 * Math.PI * frequency * time);
    view.setInt16(44 + index * 2, Math.round((wave / 1.18) * attack * decay * TONE_AMPLITUDE), true);
  }
  return encodeBase64(bytes);
}

export function getChatToneUri(kind: ChatTone): Promise<string> {
  if (!toneUris[kind]) {
    toneUris[kind] = (async () => {
      const path = `${ReactNativeBlobUtil.fs.dirs.CacheDir}/roundup-chat-${kind}-v5.wav`;
      if (!(await ReactNativeBlobUtil.fs.exists(path))) {
        await ReactNativeBlobUtil.fs.writeFile(path, makeToneWav(kind), 'base64');
      }
      return `file://${path}`;
    })().catch(error => {
      delete toneUris[kind];
      throw error;
    });
  }
  return toneUris[kind];
}
