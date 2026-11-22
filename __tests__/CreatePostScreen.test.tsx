import React from 'react';
import ReactTestRenderer, { act } from 'react-test-renderer';
import { Text } from 'react-native';

jest.mock('@react-navigation/native', () => ({
  ...jest.requireActual('@react-navigation/native'),
  useIsFocused: () => true,
}));

const mockLaunchImageLibrary = jest.fn((_options: unknown) => new Promise(() => undefined));
jest.mock('react-native-image-picker', () => ({ launchImageLibrary: (options: unknown) => mockLaunchImageLibrary(options), launchCamera: jest.fn() }));
jest.mock('react-native-compressor', () => ({
  Video: { compress: jest.fn(async (uri: string) => uri) },
  getVideoMetaData: jest.fn(async () => ({ duration: 10, height: 1920, width: 1080 })),
}));
jest.mock('react-native-safe-area-context', () => {
  const ReactModule = require('react');
  const Native = require('react-native');
  return { SafeAreaView: ({ children, ...props }: any) => ReactModule.createElement(Native.View, props, children) };
});
jest.mock('../src/components/CaptionBottomSheet', () => {
  const ReactModule = require('react');
  const Native = require('react-native');
  return ({ visible, ...props }: any) => visible ? ReactModule.createElement(Native.View, { testID: 'caption-composer', ...props }) : null;
});
jest.mock('../src/components/VideoEditor', () => {
  const ReactModule = require('react');
  const Native = require('react-native');
  return ({ visible, onBack }: any) => visible ? ReactModule.createElement(Native.View, { testID: 'video-editor', onBack }) : null;
});
jest.mock('../src/components/MediaPickerSheet', () => {
  const ReactModule = require('react');
  const Native = require('react-native');
  return ({ visible, ...props }: any) => visible ? ReactModule.createElement(Native.View, { testID: 'media-picker-sheet', ...props }) : null;
});
jest.mock('../src/components/RoundupLoader', () => {
  const ReactModule = require('react');
  const Native = require('react-native');
  return ({ label }: { label: string }) => ReactModule.createElement(Native.Text, null, label);
});
jest.mock('../src/services/postUploadQueue', () => ({ queuePostUpload: jest.fn(), releaseTemporaryMedia: jest.fn() }));
jest.mock('../src/services/appwriteContent', () => ({ createPost: jest.fn() }));
jest.mock('../src/services/appwrite', () => ({ createAppwriteId: () => 'post-request-id' }));
jest.mock('../src/services/nearby', () => ({ getCurrentLocation: jest.fn(), getPostingLocation: jest.fn(), requestForegroundLocationPermission: jest.fn() }));
jest.mock('../src/services/videoEditing', () => ({ exportEditedVideo: jest.fn() }));
jest.mock('../src/navigation/uriRouter', () => ({ roundupUri: jest.fn(), routeRoundupUri: jest.fn() }));

import CreatePostScreen from '../src/screens/CreatePostScreen';
import { queuePostUpload } from '../src/services/postUploadQueue';
import { routeRoundupUri } from '../src/navigation/uriRouter';
import { Video as VideoCompressor } from 'react-native-compressor';

test('compressed carousel videos cannot upload the picker originalPath instead', async () => {
  (VideoCompressor.compress as jest.Mock).mockResolvedValueOnce('file:///cache/compressed.mp4');
  let renderer!: ReactTestRenderer.ReactTestRenderer;
  await act(async () => {
    renderer = ReactTestRenderer.create(<CreatePostScreen navigation={{ goBack: jest.fn() }} route={{ params: { mode: 'media' } }} />);
  });
  await act(async () => {
    renderer.root.findByProps({ testID: 'media-picker-sheet' }).props.onContinue([
      { uri: 'file:///source.mov', originalPath: '/source.mov', type: 'video/quicktime', duration: 10 },
      { uri: 'file:///photo.jpg', type: 'image/jpeg' },
    ]);
  });
  const video = renderer.root.findByProps({ testID: 'caption-composer' }).props.media[0];
  expect(video.uri).toBe('file:///cache/compressed.mp4');
  expect(video.originalPath).toBeUndefined();
  expect(video.type).toBe('video/mp4');
  await act(async () => { renderer.unmount(); });
});

test('post opens the in-app gallery and blocks the composer until Next', async () => {
  let renderer!: ReactTestRenderer.ReactTestRenderer;
  await act(async () => {
    renderer = ReactTestRenderer.create(<CreatePostScreen navigation={{ goBack: jest.fn() }} route={{ params: { mode: 'media' } }} />);
  });

  expect(mockLaunchImageLibrary).not.toHaveBeenCalled();
  const picker = renderer.root.findByProps({ testID: 'media-picker-sheet' });
  expect(picker.props.maxSelection).toBe(10);
  expect(renderer.root.findAllByProps({ testID: 'post-preparing-overlay' })).toHaveLength(0);

  await act(async () => { picker.props.onContinue([{ uri: 'file:///photo.jpg', type: 'image/jpeg' }]); });
  expect(renderer.root.findAllByProps({ testID: 'post-preparing-overlay' })).toHaveLength(0);

  await act(async () => { renderer.unmount(); });
});

test('back from the single-video editor returns to the gallery, not the post preview', async () => {
  let renderer!: ReactTestRenderer.ReactTestRenderer;
  await act(async () => {
    renderer = ReactTestRenderer.create(<CreatePostScreen navigation={{ goBack: jest.fn() }} route={{ params: { mode: 'media' } }} />);
  });

  const picker = renderer.root.findByProps({ testID: 'media-picker-sheet' });
  await act(async () => {
    picker.props.onContinue([{ uri: 'file:///clip.mp4', type: 'video/mp4', duration: 10 }]);
  });
  const editor = renderer.root.findByProps({ testID: 'video-editor' });
  await act(async () => { editor.props.onBack(); });

  expect(renderer.root.findAllByProps({ testID: 'video-editor' })).toHaveLength(0);
  expect(renderer.root.findByProps({ testID: 'media-picker-sheet' })).toBeTruthy();
  expect(renderer.root.findAllByProps({ testID: 'post-preparing-overlay' })).toHaveLength(0);
  await act(async () => { renderer.unmount(); });
});

test('closing the initial gallery does not flash a gallery prompt or loader', async () => {
  let renderer!: ReactTestRenderer.ReactTestRenderer;
  const goBack = jest.fn();
  await act(async () => {
    renderer = ReactTestRenderer.create(<CreatePostScreen navigation={{ canGoBack: () => true, goBack }} route={{ params: { mode: 'media' } }} />);
  });
  await act(async () => { renderer.root.findByProps({ testID: 'media-picker-sheet' }).props.onClose(); });
  expect(goBack).toHaveBeenCalledTimes(1);
  expect(routeRoundupUri).not.toHaveBeenCalled();
  expect(renderer.root.findAllByProps({ testID: 'post-preparing-overlay' })).toHaveLength(0);
  expect(renderer.root.findAllByType(Text).some(node =>
    node.children.includes('No media selected') || node.children.includes('Opening gallery...'))).toBe(false);
  await act(async () => { renderer.unmount(); });
});

test('closing the post composer returns to its previous screen', async () => {
  const goBack = jest.fn();
  let renderer!: ReactTestRenderer.ReactTestRenderer;
  await act(async () => {
    renderer = ReactTestRenderer.create(<CreatePostScreen navigation={{ canGoBack: () => true, goBack }} route={{ params: { mode: 'brief' } }} />);
  });
  await act(async () => {
    const close = renderer.root.findByProps({ testID: 'caption-composer' }).props.onClose;
    close();
    close();
  });
  expect(goBack).toHaveBeenCalledTimes(1);
  expect(routeRoundupUri).not.toHaveBeenCalled();
  await act(async () => { renderer.unmount(); });
});

test('a directly opened composer returns to its own tab root instead of Home', async () => {
  const navigate = jest.fn();
  let renderer!: ReactTestRenderer.ReactTestRenderer;
  await act(async () => {
    renderer = ReactTestRenderer.create(<CreatePostScreen navigation={{ canGoBack: () => false, getState: () => ({ routeNames: ['ProfileMain', 'CreatePost'] }), navigate }} route={{ name: 'CreatePost', params: { mode: 'brief' } }} />);
  });
  await act(async () => { renderer.root.findByProps({ testID: 'caption-composer' }).props.onClose(); });
  expect(navigate).toHaveBeenCalledWith('ProfileMain');
  expect(routeRoundupUri).not.toHaveBeenCalled();
  await act(async () => { renderer.unmount(); });
});

test('photo posts pass Manage post settings to the upload queue', async () => {
  (queuePostUpload as jest.Mock).mockReturnValue(true);
  let renderer!: ReactTestRenderer.ReactTestRenderer;
  await act(async () => {
    renderer = ReactTestRenderer.create(<CreatePostScreen navigation={{ goBack: jest.fn() }} route={{ params: { mode: 'media' } }} />);
  });

  await act(async () => {
    renderer.root.findByProps({ testID: 'media-picker-sheet' }).props.onContinue([{ uri: 'file:///photo.jpg', type: 'image/jpeg' }]);
  });
  const settings = { comments: false, dislikeCount: true, likeCount: false, saveCount: true, shareCount: true, viewCount: false };
  await act(async () => {
    await renderer.root.findByProps({ testID: 'caption-composer' }).props.onPost({ caption: 'Photo', interactionSettings: settings, mediaFit: 'cover' });
  });

  expect(queuePostUpload).toHaveBeenCalledWith(
    expect.any(Array), 'Photo', 'cover', expect.any(Object),
    expect.objectContaining({ interactionSettings: settings }), 'post-request-id',
  );
  expect(renderer.root.findAllByProps({ testID: 'caption-composer' })).toHaveLength(0);
  await act(async () => { renderer.unmount(); });
});

test('reordering preview thumbnails changes the queued media order', async () => {
  (queuePostUpload as jest.Mock).mockReturnValue(true);
  let renderer!: ReactTestRenderer.ReactTestRenderer;
  await act(async () => {
    renderer = ReactTestRenderer.create(<CreatePostScreen navigation={{ goBack: jest.fn() }} route={{ params: { mode: 'media' } }} />);
  });

  await act(async () => {
    renderer.root.findByProps({ testID: 'media-picker-sheet' }).props.onContinue([
      { uri: 'file:///first.jpg', type: 'image/jpeg' },
      { uri: 'file:///second.jpg', type: 'image/jpeg' },
    ]);
  });
  await act(async () => {
    renderer.root.findByProps({ testID: 'caption-composer' }).props.onReorderMedia(0, 1);
  });
  expect(renderer.root.findByProps({ testID: 'caption-composer' }).props.media.map((item: { uri: string }) => item.uri))
    .toEqual(['file:///second.jpg', 'file:///first.jpg']);

  await act(async () => {
    await renderer.root.findByProps({ testID: 'caption-composer' }).props.onPost({ caption: 'Carousel' });
  });
  expect((queuePostUpload as jest.Mock).mock.calls.at(-1)?.[0].map((item: { uri: string }) => item.uri))
    .toEqual(['file:///second.jpg', 'file:///first.jpg']);
  await act(async () => { renderer.unmount(); });
});
