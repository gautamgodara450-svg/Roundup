import AsyncStorage from '@react-native-async-storage/async-storage';
import ReactNativeBlobUtil from 'react-native-blob-util';

import { clearAllOfflineCaches, clearOfflineCache, writeOfflineCache } from '../src/services/offlineCache';

jest.mock('@react-native-async-storage/async-storage', () => ({
  __esModule: true,
  default: {
    getItem: jest.fn(),
  },
}));

const getItem = AsyncStorage.getItem as jest.MockedFunction<typeof AsyncStorage.getItem>;
const fs = ReactNativeBlobUtil.fs as typeof ReactNativeBlobUtil.fs & {
  exists: jest.Mock;
  unlink: jest.Mock;
  writeFile: jest.Mock;
};

beforeEach(() => {
  jest.clearAllMocks();
  fs.exists.mockResolvedValue(false);
  fs.unlink.mockResolvedValue(undefined);
  fs.writeFile.mockResolvedValue(undefined);
});

test('does not persist cache data owned by a different or signed-out account', async () => {
  getItem.mockResolvedValue('current-user');

  await writeOfflineCache('feed-test-owner', 'previous-user', [{ id: 'private-ordering' }]);

  expect(fs.writeFile).not.toHaveBeenCalled();
});

test('serializes clear after an in-flight write so logout cannot leave a recreated cache', async () => {
  getItem.mockResolvedValue('current-user');
  fs.exists.mockResolvedValue(true);
  let finishWrite!: () => void;
  fs.writeFile.mockImplementation(() => new Promise<void>(resolve => {
    finishWrite = resolve;
  }));

  const write = writeOfflineCache('feed-test-race', 'current-user', [{ id: 'post-1' }]);
  for (let attempt = 0; attempt < 10 && !finishWrite; attempt += 1) {
    await Promise.resolve();
  }
  const clear = clearOfflineCache('feed-test-race');

  expect(finishWrite).toEqual(expect.any(Function));
  expect(fs.unlink).not.toHaveBeenCalled();
  finishWrite();
  await Promise.all([write, clear]);

  expect(fs.writeFile).toHaveBeenCalledTimes(1);
  expect(fs.unlink).toHaveBeenCalledTimes(1);
  expect(fs.writeFile.mock.invocationCallOrder[0]).toBeLessThan(fs.unlink.mock.invocationCallOrder[0]);
});

test('logout clears the current chats cache as well as legacy cache keys', async () => {
  fs.exists.mockResolvedValue(true);

  await clearAllOfflineCaches();

  expect(fs.unlink).toHaveBeenCalledWith(expect.stringContaining('roundup-offline-chats-v3.json'));
});
