import React from 'react';
import ReactTestRenderer, { act } from 'react-test-renderer';
import { Alert, Modal, ScrollView, Text, TextInput, StyleSheet } from 'react-native';

const mockPreventRemove = jest.fn();
const mockLaunchImageLibrary = jest.fn();

jest.mock('@react-navigation/native', () => ({
  DefaultTheme: { colors: {} },
  usePreventRemove: (prevent: boolean, callback: (event: any) => void) => mockPreventRemove(prevent, callback),
  useFocusEffect: (callback: () => void | (() => void)) => require('react').useEffect(callback, [callback]),
}));
jest.mock('react-native-safe-area-context', () => {
  const ReactModule = require('react');
  const Native = require('react-native');
  return {
    SafeAreaView: ({ children, ...props }: any) => ReactModule.createElement(Native.View, props, children),
    useSafeAreaInsets: () => ({ top: 0, right: 0, bottom: 18, left: 0 }),
  };
});
jest.mock('react-native-paper', () => {
  const ReactModule = require('react');
  const Native = require('react-native');
  return {
    TouchableRipple: ({ children, ...props }: any) => ReactModule.createElement(Native.Pressable, props, children),
  };
});
jest.mock('react-native-image-picker', () => ({
  launchImageLibrary: (...args: unknown[]) => mockLaunchImageLibrary(...args),
}));
jest.mock('../src/components/MotionPressable', () => {
  const ReactModule = require('react');
  const Native = require('react-native');
  return ({ children, ...props }: any) => ReactModule.createElement(Native.Pressable, props, children);
});
jest.mock('../src/components/CatAvatar', () => {
  const ReactModule = require('react');
  const Native = require('react-native');
  return () => ReactModule.createElement(Native.View);
});
jest.mock('../src/components/MediaPickerSheet', () => {
  const ReactModule = require('react');
  const Native = require('react-native');
  return ({ visible, ...props }: any) => visible
    ? ReactModule.createElement(Native.View, { testID: 'profile-gallery', ...props })
    : null;
});
jest.mock('../src/components/ProfilePhotoPreview', () => {
  const ReactModule = require('react');
  const Native = require('react-native');
  return ({ visible, ...props }: any) => visible
    ? ReactModule.createElement(Native.View, { testID: 'profile-photo-preview', ...props })
    : null;
});
jest.mock('../src/hooks/useReducedMotion', () => () => true);
jest.mock('../src/context/AppDataContext', () => ({
  useAppProfile: () => ({ profile: { name: 'Alice', username: 'alice', bio: 'Hello', avatar: '' } }),
  useAppActions: () => ({ updateProfile: jest.fn() }),
}));
jest.mock('../src/services/appwrite', () => ({
  deleteAppwriteFile: jest.fn(),
  getAppwriteFileIdFromViewUrl: jest.fn(),
  getAppwriteFileViewUrl: jest.fn(),
  uploadAppwriteFile: jest.fn(),
}));
jest.mock('../src/services/appwriteAuth', () => ({ getCurrentAppwriteUser: jest.fn() }));
jest.mock('../src/services/appwriteProfile', () => ({ isUsernameAvailable: jest.fn() }));
jest.mock('../src/services/mediaOptimization', () => ({
  optimizeImageForUpload: jest.fn(),
  releaseOptimizedImage: jest.fn(),
}));

import EditProfileScreen from '../src/screens/EditProfileScreen';
import ScreenHeader from '../src/components/ScreenHeader';

test('places photo beside stacked name fields and Save in the header right corner', async () => {
  let renderer!: ReactTestRenderer.ReactTestRenderer;
  try {
    await act(async () => { renderer = ReactTestRenderer.create(<EditProfileScreen navigation={{ goBack: jest.fn(), dispatch: jest.fn() }} />); });
    const identity = renderer.root.findByProps({ testID: 'edit-profile-identity' });
    expect(StyleSheet.flatten(identity.props.style).flexDirection).toBe('row');
    expect(identity.findByProps({ accessibilityLabel: 'Profile photo options' })).toBeTruthy();
    expect(identity.findByProps({ accessibilityLabel: 'Name' })).toBeTruthy();
    expect(identity.findByProps({ accessibilityLabel: 'Username' })).toBeTruthy();
    expect(identity.findAllByProps({ accessibilityLabel: 'Bio' })).toHaveLength(0);
    const usernameHelp = identity.findAllByType(Text).find(node =>
      typeof node.props.children === 'string' && node.props.children.startsWith('Letters, numbers'))!;
    expect(usernameHelp.props.numberOfLines).toBe(2);
    expect(usernameHelp.props.children.split('\n')).toHaveLength(2);
    expect(StyleSheet.flatten(usernameHelp.props.style).fontSize).toBe(11);
    const bioBox = renderer.root.findByProps({ testID: 'edit-profile-bio-box' });
    const bio = bioBox.findByProps({ accessibilityLabel: 'Bio' });
    expect(StyleSheet.flatten(bio.props.style).minHeight).toBe(96);
    expect(bioBox.findAllByType(Text)).toHaveLength(1);
    expect(bioBox.findByProps({ pointerEvents: 'none' })).toBeTruthy();
    const save = renderer.root.findByProps({ accessibilityLabel: 'Save profile' });
    expect(renderer.root.findByType(ScreenHeader).findByProps({ accessibilityLabel: 'Save profile' })).toBe(save);
    expect(save.props.disabled).toBe(true);
    await act(async () => { identity.findByProps({ accessibilityLabel: 'Name' }).props.onChangeText('Alicia'); });
    expect(renderer.root.findByProps({ accessibilityLabel: 'Save profile' }).props.disabled).toBe(false);
  } finally {
    await act(async () => { renderer?.unmount(); });
  }
});

test('successful profile save returns without a Done confirmation', async () => {
  const navigation = { goBack: jest.fn(), dispatch: jest.fn() };
  const alertSpy = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
  let renderer!: ReactTestRenderer.ReactTestRenderer;
  try {
    await act(async () => { renderer = ReactTestRenderer.create(<EditProfileScreen navigation={navigation} />); });
    await act(async () => { renderer.root.findByProps({ accessibilityLabel: 'Name' }).props.onChangeText('Alicia'); });
    await act(async () => { await renderer.root.findByProps({ accessibilityLabel: 'Save profile' }).props.onPress(); });
    expect(navigation.goBack).toHaveBeenCalledTimes(1);
    expect(alertSpy).not.toHaveBeenCalled();
  } finally { await act(async () => renderer?.unmount()); alertSpy.mockRestore(); }
});

test('uses direct native input boxes and confirms unsaved navigation once', async () => {
  const navigation = { goBack: jest.fn(), dispatch: jest.fn() };
  const alertSpy = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
  let renderer!: ReactTestRenderer.ReactTestRenderer;
  try {
    await act(async () => { renderer = ReactTestRenderer.create(<EditProfileScreen navigation={navigation} />); });
    expect(renderer.root.findAllByType(TextInput)).toHaveLength(3);
    expect(renderer.root.findByType(ScrollView).props.keyboardShouldPersistTaps).toBe('always');
    for (const label of ['Name', 'Username', 'Bio']) {
      const field = renderer.root.findByProps({ accessibilityLabel: label });
      expect(StyleSheet.flatten(field.props.style).borderWidth).toBe(1);
      expect(field.props.editable).not.toBe(false);
      expect(field.props.onPressIn).toEqual(expect.any(Function));
      let fieldTarget = field.parent;
      while (fieldTarget && !fieldTarget.props.onPress) fieldTarget = fieldTarget.parent;
      expect(fieldTarget?.props.onPress).toEqual(expect.any(Function));
    }
    expect(mockPreventRemove.mock.lastCall?.[0]).toBe(false);

    await act(async () => renderer.root.findByProps({ accessibilityLabel: 'Name' }).props.onChangeText('Alicia'));
    expect(mockPreventRemove.mock.lastCall?.[0]).toBe(true);
    const blockedAction = { type: 'GO_BACK' };
    await act(async () => mockPreventRemove.mock.lastCall?.[1]({ data: { action: blockedAction } }));
    expect(alertSpy).toHaveBeenCalledWith('Discard changes?', expect.any(String), expect.any(Array));
    const buttons = alertSpy.mock.lastCall?.[2];
    await act(async () => buttons?.find(button => button.text === 'Discard')?.onPress?.());
    expect(navigation.dispatch).toHaveBeenCalledWith(blockedAction);
  } finally {
    await act(async () => { renderer?.unmount(); });
    alertSpy.mockRestore();
  }
});

test('configures Next without keyboard dismissal and preserves edited text', async () => {
  const navigation = { goBack: jest.fn(), dispatch: jest.fn() };
  let renderer!: ReactTestRenderer.ReactTestRenderer;
  try {
    await act(async () => { renderer = ReactTestRenderer.create(<EditProfileScreen navigation={navigation} />); });
    const name = renderer.root.findByProps({ accessibilityLabel: 'Name' });
    expect(name.props.returnKeyType).toBe('next');
    expect(name.props.submitBehavior).toBe('submit');
    await act(async () => name.props.onChangeText('Alicia'));
    expect(name.props.onSubmitEditing).toEqual(expect.any(Function));

    const username = renderer.root.findByProps({ accessibilityLabel: 'Username' });
    expect(StyleSheet.flatten(username.props.style).paddingLeft).toBe(36);
    expect(username.props.value).toBe('alice');
    expect(username.props.submitBehavior).toBe('submit');
    await act(async () => username.props.onChangeText('ALICIA!'));
    expect(username.props.onSubmitEditing).toEqual(expect.any(Function));

    const bio = renderer.root.findByProps({ accessibilityLabel: 'Bio' });
    expect(bio.props.submitBehavior).toBe('newline');
    await act(async () => bio.props.onChangeText('First line\nSecond line'));
    expect(renderer.root.findByProps({ accessibilityLabel: 'Name' }).props.value).toBe('Alicia');
    expect(renderer.root.findByProps({ accessibilityLabel: 'Username' }).props.value).toBe('alicia');
    expect(renderer.root.findByProps({ accessibilityLabel: 'Bio' }).props.value).toBe('First line\nSecond line');
  } finally {
    await act(async () => { renderer?.unmount(); });
  }
});

test('photo editor respects reduced motion and dismisses from its scrim', async () => {
  const navigation = { goBack: jest.fn(), dispatch: jest.fn() };
  let renderer!: ReactTestRenderer.ReactTestRenderer;
  try {
    await act(async () => { renderer = ReactTestRenderer.create(<EditProfileScreen navigation={navigation} />); });
    await act(async () => renderer.root.findByProps({ accessibilityLabel: 'Profile photo options' }).props.onPress());
    expect(StyleSheet.flatten(renderer.root.findByProps({ testID: 'profile-photo-menu' }).props.style)).toMatchObject({ width: 184, borderRadius: 16, paddingVertical: 5 });
    expect(renderer.root.findByProps({ accessibilityLabel: 'Change profile photo' })).toBeTruthy();
    await act(async () => renderer.root.findByProps({ accessibilityLabel: 'Change profile photo' }).props.onPress());
    await act(async () => { await new Promise<void>(resolve => setTimeout(resolve, 20)); });
    const gallery = renderer.root.findByProps({ testID: 'profile-gallery' });
    expect(gallery.props.photoOnly).toBe(true);
    expect(gallery.props.maxSelection).toBe(1);
    await act(async () => gallery.props.onContinue([{ uri: 'file:///photo.jpg', width: 1200, height: 1000 }]));
    expect(renderer.root.findByType(Modal).props.visible).toBe(true);
    expect(renderer.root.findByType(Modal).props.animationType).toBe('none');
    await act(async () => renderer.root.findByProps({ accessibilityLabel: 'Dismiss photo editor' }).props.onPress());
    expect(renderer.root.findByType(Modal).props.visible).toBe(false);
  } finally {
    await act(async () => { renderer?.unmount(); });
  }
});
