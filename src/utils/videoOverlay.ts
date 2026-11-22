import { Platform, type TextStyle } from 'react-native';

export type VideoOverlayFont = 'bold' | 'clean' | 'serif' | 'mono';
export type VideoOverlayBackground = 'none' | 'black' | 'white';
export type VideoOverlay = { text: string; x: number; y: number; font: VideoOverlayFont; background?: VideoOverlayBackground };

export const VIDEO_OVERLAY_TEXT_LIMIT = 64;
export const VIDEO_OVERLAY_FIELD_LIMIT = 80;
export const VIDEO_OVERLAY_FONTS: VideoOverlayFont[] = ['bold', 'clean', 'serif', 'mono'];
export const VIDEO_OVERLAY_BACKGROUNDS: VideoOverlayBackground[] = ['none', 'black', 'white'];

const clampPosition = (value: number) => Math.max(5, Math.min(95, Math.round(value)));
const encodedOverlayV1 = /^@v1:(\d{1,3}):(\d{1,3}):([0-3])\|([\s\S]*)$/;
const encodedOverlayV2 = /^@v2:(\d{1,3}):(\d{1,3}):([0-3]):([0-2])\|([\s\S]*)$/;
const encodedOverlayV3 = /^@v3\|([\s\S]*)$/;

const splitEscaped = (value: string) => {
  const segments: string[] = [];
  let segment = '';
  let escaped = false;
  for (const character of value) {
    if (escaped) {
      segment += character;
      escaped = false;
    } else if (character === '\\') {
      escaped = true;
    } else if (character === '|') {
      segments.push(segment);
      segment = '';
    } else {
      segment += character;
    }
  }
  if (escaped) segment += '\\';
  segments.push(segment);
  return segments;
};

export function decodeVideoOverlays(value?: string): VideoOverlay[] {
  const raw = String(value || '').trim();
  if (!raw) return [];
  const multi = encodedOverlayV3.exec(raw);
  if (!multi) return [decodeVideoOverlay(raw)];
  return splitEscaped(multi[1]).flatMap(segment => {
    const match = /^(\d{1,3}),(\d{1,3}),([0-3]),([0-2]),([\s\S]+)$/.exec(segment);
    if (!match) return [];
    return [{
      text: match[5],
      x: clampPosition(Number(match[1])),
      y: clampPosition(Number(match[2])),
      font: VIDEO_OVERLAY_FONTS[Number(match[3])],
      background: VIDEO_OVERLAY_BACKGROUNDS[Number(match[4])],
    }];
  });
}

export function encodeVideoOverlays(overlays: VideoOverlay[]): string {
  const valid = overlays.filter(overlay => overlay.text.trim());
  if (!valid.length) return '';
  if (valid.length === 1) return encodeVideoOverlay(valid[0]);
  const encoded = `@v3|${valid.map(overlay => [
    clampPosition(overlay.x),
    clampPosition(overlay.y),
    Math.max(0, VIDEO_OVERLAY_FONTS.indexOf(overlay.font)),
    Math.max(0, VIDEO_OVERLAY_BACKGROUNDS.indexOf(overlay.background || 'none')),
    overlay.text.trim().slice(0, VIDEO_OVERLAY_TEXT_LIMIT).replace(/[\\|]/g, '\\$&'),
  ].join(',')).join('|')}`;
  if (encoded.length > VIDEO_OVERLAY_FIELD_LIMIT) {
    throw new Error('Too much video text. Shorten or remove a text layer.');
  }
  return encoded;
}

export function decodeVideoOverlay(value?: string): VideoOverlay {
  const raw = String(value || '').trim();
  const v2 = encodedOverlayV2.exec(raw);
  if (v2) return {
    text: v2[5],
    x: clampPosition(Number(v2[1])),
    y: clampPosition(Number(v2[2])),
    font: VIDEO_OVERLAY_FONTS[Number(v2[3])],
    background: VIDEO_OVERLAY_BACKGROUNDS[Number(v2[4])],
  };
  const match = encodedOverlayV1.exec(raw);
  if (!match) return { text: raw, x: 50, y: 50, font: 'bold', background: 'none' };
  return {
    text: match[4],
    x: clampPosition(Number(match[1])),
    y: clampPosition(Number(match[2])),
    font: VIDEO_OVERLAY_FONTS[Number(match[3])],
    background: 'none',
  };
}

export function encodeVideoOverlay(overlay: VideoOverlay): string {
  const text = overlay.text.trim().slice(0, VIDEO_OVERLAY_TEXT_LIMIT);
  if (!text) return '';
  const x = clampPosition(overlay.x);
  const y = clampPosition(overlay.y);
  const fontIndex = Math.max(0, VIDEO_OVERLAY_FONTS.indexOf(overlay.font));
  if (overlay.background && overlay.background !== 'none') {
    const backgroundIndex = VIDEO_OVERLAY_BACKGROUNDS.indexOf(overlay.background);
    return `@v2:${x}:${y}:${fontIndex}:${backgroundIndex}|${text}`;
  }
  return `@v1:${x}:${y}:${fontIndex}|${text}`;
}

export function videoOverlayBackgroundStyle(background: VideoOverlayBackground): TextStyle {
  if (background === 'black') return {
    backgroundColor: 'rgba(0,0,0,0.86)', borderRadius: 8, color: '#FFFFFF',
    overflow: 'hidden', paddingHorizontal: 9, paddingVertical: 4,
  };
  if (background === 'white') return {
    backgroundColor: '#FFFFFF', borderRadius: 8, color: '#111111',
    overflow: 'hidden', paddingHorizontal: 9, paddingVertical: 4,
  };
  return { backgroundColor: 'transparent', paddingHorizontal: 0, paddingVertical: 0 };
}

export function videoOverlayFontStyle(font: VideoOverlayFont): TextStyle {
  switch (font) {
    case 'clean': return { fontSize: 23, fontWeight: '500' };
    case 'serif': return { fontFamily: Platform.OS === 'ios' ? 'Georgia' : 'serif', fontSize: 24, fontWeight: '700' };
    case 'mono': return { fontFamily: Platform.OS === 'ios' ? 'Courier' : 'monospace', fontSize: 20, fontWeight: '700' };
    default: return { fontSize: 24, fontWeight: '800' };
  }
}
