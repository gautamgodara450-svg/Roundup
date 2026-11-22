import { decodeVideoOverlay, decodeVideoOverlays, encodeVideoOverlay, encodeVideoOverlays, VIDEO_OVERLAY_TEXT_LIMIT } from '../src/utils/videoOverlay';

test('video text position and font survive the existing 80-character post field', () => {
  const encoded = encodeVideoOverlay({ text: 'A video caption', x: 72, y: 28, font: 'serif' });
  expect(encoded.length).toBeLessThanOrEqual(80);
  expect(decodeVideoOverlay(encoded)).toEqual({ text: 'A video caption', x: 72, y: 28, font: 'serif', background: 'none' });
});

test('legacy plain video text retains a centered overlay', () => {
  expect(decodeVideoOverlay('Existing text')).toEqual({ text: 'Existing text', x: 50, y: 50, font: 'bold', background: 'none' });
});

test('new text is bounded before it reaches the backend', () => {
  const encoded = encodeVideoOverlay({ text: 'a'.repeat(100), x: 50, y: 50, font: 'mono' });
  expect(decodeVideoOverlay(encoded).text).toHaveLength(VIDEO_OVERLAY_TEXT_LIMIT);
  expect(encoded.length).toBeLessThanOrEqual(80);
});

test.each(['black', 'white'] as const)('%s padding survives post serialization', background => {
  const encoded = encodeVideoOverlay({ text: 'Move me', x: 35, y: 61, font: 'clean', background });
  expect(encoded).toMatch(/^@v2:/);
  expect(encoded.length).toBeLessThanOrEqual(80);
  expect(decodeVideoOverlay(encoded)).toEqual({ text: 'Move me', x: 35, y: 61, font: 'clean', background });
});

test('two text layers retain independent positions and styles in the post field', () => {
  const layers = [
    { text: 'First', x: 27, y: 35, font: 'bold' as const, background: 'black' as const },
    { text: 'Second', x: 76, y: 68, font: 'serif' as const, background: 'white' as const },
  ];
  const encoded = encodeVideoOverlays(layers);
  expect(encoded).toMatch(/^@v3\|/);
  expect(encoded.length).toBeLessThanOrEqual(80);
  expect(decodeVideoOverlays(encoded)).toEqual(layers);
});

test('multiple text layers escape separators and reject data larger than backend column', () => {
  const layers = [
    { text: 'One|Two\\Three', x: 20, y: 20, font: 'clean' as const },
    { text: 'Four', x: 70, y: 70, font: 'mono' as const },
  ];
  expect(decodeVideoOverlays(encodeVideoOverlays(layers)).map(layer => layer.text))
    .toEqual(layers.map(layer => layer.text));
  expect(() => encodeVideoOverlays([
    { text: 'a'.repeat(40), x: 50, y: 50, font: 'bold' },
    { text: 'b'.repeat(40), x: 50, y: 50, font: 'bold' },
  ])).toThrow('Too much video text');
});
