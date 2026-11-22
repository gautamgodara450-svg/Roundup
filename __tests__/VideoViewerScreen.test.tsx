import React from 'react';
import ReactTestRenderer, { act } from 'react-test-renderer';

jest.mock('@react-navigation/native', () => ({ DefaultTheme: { colors: {} }, useIsFocused: () => true }));
jest.mock('react-native-video', () => ({
  __esModule: true,
  default: jest.fn(() => null),
}));
jest.mock('../src/services/saveChatMedia', () => ({
  saveChatMediaToDevice: jest.fn(),
}));
jest.mock('../src/services/appwrite', () => ({
  getAppwriteFileIdFromViewUrl: () => undefined,
  getAppwriteRealtimeJwt: jest.fn(),
}));

import Video from 'react-native-video';
import VideoViewerScreen from '../src/screens/VideoViewerScreen';

test('retrying a failed video does not also toggle player pause', async () => {
  const navigation = { goBack: jest.fn() };
  let renderer!: ReactTestRenderer.ReactTestRenderer;
  await act(async () => {
    renderer = ReactTestRenderer.create(
      <VideoViewerScreen navigation={navigation as any} route={{ params: { video: 'https://example.com/video.mp4' } } as any} />,
    );
  });

  const video = Video as unknown as jest.Mock;
  const initiallyPaused = video.mock.calls.at(-1)?.[0].paused;
  await act(async () => { video.mock.calls.at(-1)?.[0].onError(); });
  const retry = renderer.root.findAllByProps({ accessibilityLabel: 'Retry loading video' })
    .find(node => typeof node.props.onPress === 'function');
  if (!retry) throw new Error('Retry control is missing');

  const stopPropagation = jest.fn();
  await act(async () => { retry.props.onPress({ stopPropagation }); });
  expect(stopPropagation).toHaveBeenCalledTimes(1);
  expect(video.mock.calls.at(-1)?.[0].paused).toBe(initiallyPaused);

  await act(async () => { renderer.unmount(); });
});
