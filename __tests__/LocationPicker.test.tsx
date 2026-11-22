import React from 'react';
import ReactTestRenderer, { act } from 'react-test-renderer';
import { Keyboard } from 'react-native';
import { PaperProvider } from 'react-native-paper';

jest.mock('../src/services/appwriteLocations', () => ({
  displayLocation: (name: string) => ({ id: name.toLowerCase(), name: name.trim(), address: '' }),
  listSavedLocationNames: jest.fn(() => Promise.resolve([])),
  normalizeLocationName: (name: string) => name.replace(/\s+/g, ' ').trim().slice(0, 120),
}));

import LocationPicker from '../src/components/LocationPicker';
import { listSavedLocationNames } from '../src/services/appwriteLocations';
import { roundupLightTheme } from '../src/theme/material3';

const renderPicker = async (props: Partial<React.ComponentProps<typeof LocationPicker>> = {}) => {
  let renderer!: ReactTestRenderer.ReactTestRenderer;
  await act(async () => {
    renderer = ReactTestRenderer.create(
      <PaperProvider theme={roundupLightTheme}>
        <LocationPicker onBack={jest.fn()} onSelect={jest.fn()} {...props} />
      </PaperProvider>,
    );
  });
  return renderer;
};

afterEach(() => jest.clearAllMocks());

test('a typed display location can be attached without GPS or Google Places', async () => {
  const onSelect = jest.fn();
  const renderer = await renderPicker({ onSelect });
  try {
    await act(async () => renderer.root.findByProps({ accessibilityLabel: 'Enter location name' }).props.onChangeText('  City   Park  '));
    await act(async () => renderer.root.findByProps({ accessibilityLabel: 'Add location City Park' }).props.onPress());
    expect(onSelect).toHaveBeenCalledWith({ id: 'city park', name: 'City Park', address: '' });
  } finally {
    await act(async () => renderer.unmount());
  }
});

test('suggests previously used names from the signed-in account', async () => {
  jest.mocked(listSavedLocationNames).mockResolvedValueOnce(['City Cafe', 'Lake Park']);
  const onSelect = jest.fn();
  const renderer = await renderPicker({ onSelect });
  try {
    await act(async () => renderer.root.findByProps({ accessibilityLabel: 'Enter location name' }).props.onChangeText('lake'));
    expect(renderer.root.findAllByProps({ accessibilityLabel: 'Select City Cafe' })).toHaveLength(0);
    await act(async () => renderer.root.findByProps({ accessibilityLabel: 'Select Lake Park' }).props.onPress());
    expect(onSelect).toHaveBeenCalledWith({ id: 'lake park', name: 'Lake Park', address: '' });
  } finally {
    await act(async () => renderer.unmount());
  }
});

test('history failure does not block entry, and back/remove dismiss the keyboard', async () => {
  jest.mocked(listSavedLocationNames).mockRejectedValueOnce(new Error('Offline'));
  const onBack = jest.fn();
  const onRemove = jest.fn();
  const onSelect = jest.fn();
  const dismiss = jest.spyOn(Keyboard, 'dismiss').mockImplementation(() => undefined);
  const renderer = await renderPicker({ onBack, onRemove, onSelect, selectedLocation: { name: 'Old location' } });
  try {
    await act(async () => renderer.root.findByProps({ accessibilityLabel: 'Enter location name' }).props.onChangeText('New Place'));
    await act(async () => renderer.root.findByProps({ accessibilityLabel: 'Add location New Place' }).props.onPress());
    await act(async () => renderer.root.findByProps({ accessibilityLabel: 'Back to post' }).props.onPress());
    await act(async () => renderer.root.findByProps({ accessibilityLabel: 'Remove location' }).props.onPress());
    expect(onSelect).toHaveBeenCalledTimes(1);
    expect(onBack).toHaveBeenCalledTimes(1);
    expect(onRemove).toHaveBeenCalledTimes(1);
    expect(dismiss).toHaveBeenCalledTimes(3);
  } finally {
    await act(async () => renderer.unmount());
    dismiss.mockRestore();
  }
});
