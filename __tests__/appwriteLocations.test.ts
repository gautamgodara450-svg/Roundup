jest.mock('../src/services/appwrite', () => ({
  appwriteRequest: jest.fn(),
}));
jest.mock('../src/services/appwriteAuth', () => ({
  getCurrentAppwriteUser: jest.fn(() => Promise.resolve({ $id: 'signed-in-user' })),
}));
jest.mock('../src/config/environment', () => ({
  appConfig: { appwriteDatabaseId: 'roundup' },
}));

import { appwriteRequest } from '../src/services/appwrite';
import { displayLocation, listSavedLocationNames, normalizeLocationName } from '../src/services/appwriteLocations';

test('display location keeps only the chosen label, not coordinates', () => {
  expect(displayLocation('  City   Park  ')).toEqual({ id: 'city park', name: 'City Park', address: '' });
  expect(normalizeLocationName('x'.repeat(150))).toHaveLength(120);
});

test('suggestions come from signed-in account post labels and are deduplicated', async () => {
  jest.mocked(appwriteRequest).mockResolvedValueOnce({
    rows: [
      { locationName: 'City Park' },
      { locationName: 'city  park' },
      { locationName: 'Lake Cafe' },
      { locationName: '' },
    ],
  } as any);
  await expect(listSavedLocationNames()).resolves.toEqual(['City Park', 'Lake Cafe']);
  const path = jest.mocked(appwriteRequest).mock.calls[0][0];
  expect(path).toContain('/tables/posts/rows');
  expect(decodeURIComponent(path)).toContain('equal("authorId",["signed-in-user"])');
  expect(decodeURIComponent(path)).toContain('select(["locationName"])');
});
