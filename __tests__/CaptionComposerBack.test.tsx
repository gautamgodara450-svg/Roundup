import React from 'react';
import ReactTestRenderer, { act } from 'react-test-renderer';
import { Modal } from 'react-native';

jest.mock('react-native-safe-area-context', () => ({ SafeAreaView: require('react-native').View }));
jest.mock('react-native-draggable-flatlist', () => ({ __esModule: true, default: require('react-native').FlatList }));
jest.mock('react-native-video', () => 'Video');
jest.mock('../src/hooks/useReducedMotion', () => () => true);
jest.mock('../src/components/MotionPressable', () => ({ __esModule: true, default: require('react-native').Pressable }));
jest.mock('../src/components/RoundupLoader', () => 'Loader');
jest.mock('../src/components/NearbyEmptyCat', () => 'EmptyCat');
jest.mock('../src/components/CatAvatar', () => 'Avatar');
jest.mock('../src/components/PostPhotoCropPreview', () => 'PhotoPreview');
jest.mock('../src/components/VideoTextOverlay', () => 'VideoTextOverlay');
jest.mock('../src/components/LocationPicker', () => 'LocationPicker');
jest.mock('../src/components/RoundupSwitch', () => 'RoundupSwitch');
jest.mock('../src/context/AppDataContext', () => ({
  useAppConnections: () => ({ connections: [] }),
  useAppProfile: () => ({ profile: { name: 'Tester', username: 'tester', avatar: '' } }),
}));
jest.mock('../src/services/appwriteSocial', () => ({ searchProfiles: jest.fn(async () => []) }));
jest.mock('../src/services/appwriteSafety', () => ({ listBlockedUserIds: jest.fn(async () => new Set()) }));
jest.mock('../src/services/appwriteRealtime', () => ({ subscribeToProfileRows: () => () => undefined }));
jest.mock('../src/services/videoPreviewThumbnail', () => ({ getVideoPreviewThumbnail: jest.fn(async () => 'file:///thumb.jpg') }));

import CaptionBottomSheet from '../src/components/CaptionBottomSheet';

test('photo pencil enables framing, preserves each photo crop, and back exits editing first', async () => {
  const onClose = jest.fn();
  const onPost = jest.fn();
  let renderer!: ReactTestRenderer.ReactTestRenderer;
  await act(async () => {
    renderer = ReactTestRenderer.create(<CaptionBottomSheet
      visible image="" onClose={onClose} onPost={onPost}
      media={[{ uri: 'file:///portrait.jpg', type: 'image/jpeg', width: 1080, height: 2000 }]}
    />);
  });
  const press = (label: string) => renderer.root.findAllByProps({ accessibilityLabel: label })
    .find(node => typeof node.props.onPress === 'function')!.props.onPress();
  const preview = () => renderer.root.findByType('PhotoPreview' as any);
  expect(preview().props.editing).toBe(false);
  await act(async () => { press('Edit photo frame'); });
  expect(preview().props.editing).toBe(true);
  await act(async () => { preview().props.onFramingChange({ zoom: 2, focusX: 0.3, focusY: 0.8 }); });
  await act(async () => { renderer.root.findByType(Modal).props.onRequestClose(); });
  expect(onClose).not.toHaveBeenCalled();
  expect(preview().props.editing).toBe(false);
  expect(preview().props.framing).toEqual({ zoom: 2, focusX: 0.3, focusY: 0.8 });
  await act(async () => { press('Edit photo frame'); });
  await act(async () => { press('Reset photo frame'); });
  expect(preview().props.framing).toEqual({ zoom: 1, focusX: 0.5, focusY: 0.5 });
  await act(async () => { preview().props.onFramingChange({ zoom: 2, focusX: 0.3, focusY: 0.7 }); });
  await act(async () => { press('Apply photo frame'); });
  await act(async () => { press('Publish post'); });
  expect(onPost).toHaveBeenCalledWith(expect.objectContaining({
    cropOffsets: [0.7], cropFrames: [{ zoom: 2, focusX: 0.3, focusY: 0.7 }],
  }));
  await act(async () => { renderer.unmount(); });
});

test('pauses media preview immediately during publishing and while hidden', async () => {
  let finishPost!: () => void;
  const props = {
    visible: true, image: '', onClose: jest.fn(),
    media: [{ uri: 'file:///video.mp4', type: 'video/mp4', width: 1080, height: 1920 }],
    onPost: jest.fn(() => new Promise<void>(resolve => { finishPost = resolve; })),
  };
  let renderer!: ReactTestRenderer.ReactTestRenderer;
  await act(async () => { renderer = ReactTestRenderer.create(<CaptionBottomSheet {...props} />); });
  expect(renderer.root.findByType('Video' as any).props.paused).toBe(false);
  let posting!: Promise<void>;
  await act(async () => {
    posting = renderer.root.findAllByProps({ accessibilityLabel: 'Publish post' })
      .find(node => typeof node.props.onPress === 'function')!.props.onPress();
  });
  expect(renderer.root.findByType('Video' as any).props.paused).toBe(true);
  expect(renderer.root.findByType('Video' as any).props.playInBackground).toBe(false);
  await act(async () => { finishPost(); await posting; });
  await act(async () => renderer.update(<CaptionBottomSheet {...props} visible={false} />));
  const players = renderer.root.findAllByType('Video' as any);
  expect(players.every(player => player.props.paused)).toBe(true);
  await act(async () => renderer.unmount());
});

describe.each(['brief', 'media'] as const)('%s composer back navigation', mode => {
  test('system back closes tag/location picker before leaving and preserves the draft', async () => {
    const onClose = jest.fn();
    let renderer!: ReactTestRenderer.ReactTestRenderer;
    await act(async () => {
      renderer = ReactTestRenderer.create(<CaptionBottomSheet
        visible image="" textOnly={mode === 'brief'}
        media={mode === 'media' ? [{ uri: 'file:///photo.jpg', type: 'image/jpeg', width: 1080, height: 1080 }] : []}
        onClose={onClose} onPost={jest.fn()}
      />);
    });
    const press = (label: string) => {
      const button = renderer.root.findAllByProps({ accessibilityLabel: label })
        .find(node => typeof node.props.onPress === 'function');
      if (!button) throw new Error(`Missing button: ${label}`);
      button.props.onPress();
    };
    const inputLabel = mode === 'brief' ? 'Brief post text' : 'Post caption';
    const input = () => renderer.root.findAllByProps({ accessibilityLabel: inputLabel })
      .find(node => typeof node.props.onChangeText === 'function')!;
    await act(async () => { input().props.onChangeText('Keep this draft'); });
    await act(async () => { press('Tag people'); });
    expect(renderer.root.findAllByProps({ accessibilityLabel: 'Search people to tag' }).length).toBeGreaterThan(0);
    await act(async () => { renderer.root.findByType(Modal).props.onRequestClose(); });
    expect(renderer.root.findAllByProps({ accessibilityLabel: 'Search people to tag' })).toHaveLength(0);
    expect(onClose).not.toHaveBeenCalled();
    expect(input().props.value).toBe('Keep this draft');
    await act(async () => { press('Add location'); });
    expect(renderer.root.findAllByType('LocationPicker' as any)).toHaveLength(1);
    await act(async () => { renderer.root.findByType(Modal).props.onRequestClose(); });
    expect(renderer.root.findAllByType('LocationPicker' as any)).toHaveLength(0);
    expect(onClose).not.toHaveBeenCalled();
    expect(input().props.value).toBe('Keep this draft');
    await act(async () => { renderer.root.findByType(Modal).props.onRequestClose(); });
    expect(onClose).toHaveBeenCalledTimes(1);
    await act(async () => { renderer.unmount(); });
  });
});
