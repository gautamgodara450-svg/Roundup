import { Linking, Share } from 'react-native';
import { externalShareUrl, shareLinkToApp, type ExternalShareApp } from '../src/services/externalSharing';

afterEach(() => jest.restoreAllMocks());

test.each<ExternalShareApp>(['whatsapp', 'telegram', 'x', 'email'])('encodes a real post link and message for %s', app => {
  const url = externalShareUrl(app, 'roundup://post/a_b', 'Hello & welcome #1');
  expect(decodeURIComponent(url)).toContain('roundup://post/a_b');
  expect(decodeURIComponent(url)).toContain('Hello & welcome #1');
  expect(url).not.toContain(' ');
});

test('an app handoff is not a confirmed share', async () => {
  jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined);
  const chooser = jest.spyOn(Share, 'share');
  expect(await shareLinkToApp('telegram', 'roundup://post/1', 'Hello')).toBe('opened');
  expect(chooser).not.toHaveBeenCalled();
});

test('a missing app falls back to the system chooser and respects cancellation', async () => {
  jest.spyOn(Linking, 'openURL').mockRejectedValue(new Error('No handler'));
  const chooser = jest.spyOn(Share, 'share').mockResolvedValue({ action: Share.dismissedAction });
  expect(await shareLinkToApp('whatsapp', 'roundup://post/1', 'Hello')).toBe('dismissed');
  expect(chooser).toHaveBeenCalledWith({ message: 'Hello\nroundup://post/1' });
});

test('reports only a confirmed chooser share as shared', async () => {
  jest.spyOn(Linking, 'openURL').mockRejectedValue(new Error('No handler'));
  jest.spyOn(Share, 'share').mockResolvedValue({ action: Share.sharedAction });
  expect(await shareLinkToApp('email', 'roundup://post/1', 'Hello')).toBe('shared');
});
