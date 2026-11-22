jest.mock('../src/services/appwrite', () => ({ executeAppwriteFunction: jest.fn() }));
jest.mock('../src/services/appwriteAuth', () => ({ getAuthGeneration: jest.fn(() => 1), getCurrentAppwriteUser: jest.fn(async () => ({ $id: 'viewer' })) }));
import { executeAppwriteFunction } from '../src/services/appwrite';
import { getAuthGeneration } from '../src/services/appwriteAuth';
import { listRecommendedPeople, listRecommendedPosts, RecommendationsNotDeployedError } from '../src/services/recommendations';

beforeEach(() => { jest.mocked(executeAppwriteFunction).mockReset(); jest.mocked(getAuthGeneration).mockReset().mockReturnValue(1); });
test('preserves backend ordering and cursor without local reranking', async () => {
  const rows = [{ $id: 'b' }, { $id: 'a' }];
  jest.mocked(executeAppwriteFunction).mockResolvedValue({ items: rows, rankingVersion: 'hybrid-topics-v1', nextCursor: 'next' });
  expect(await listRecommendedPosts('discover', 'cursor')).toEqual({ rows, nextCursor: 'next' });
  expect(executeAppwriteFunction).toHaveBeenCalledWith(expect.any(String), { action: 'recommend_content', surface: 'discover', cursor: 'cursor' });
});
test('requests backend people recommendations, not a device connection ranking', async () => {
  jest.mocked(executeAppwriteFunction).mockResolvedValue({ items: [{ $id: 'person' }], rankingVersion: 'hybrid-topics-v1' });
  expect((await listRecommendedPeople()).rows).toEqual([{ $id: 'person' }]);
  expect(executeAppwriteFunction).toHaveBeenCalledWith(expect.any(String), { action: 'recommend_people', surface: 'people', cursor: undefined });
});
test('only an unsupported old backend enables explicit rollout fallback', async () => {
  jest.mocked(executeAppwriteFunction).mockResolvedValue({ skipped: true });
  await expect(listRecommendedPosts('home')).rejects.toBeInstanceOf(RecommendationsNotDeployedError);
  jest.mocked(executeAppwriteFunction).mockRejectedValue(new Error('Safety query failed'));
  await expect(listRecommendedPosts('home')).rejects.toThrow('Safety query failed');
});
test('rejects old account response after session changes', async () => {
  jest.mocked(executeAppwriteFunction).mockImplementation(async () => {
    jest.mocked(getAuthGeneration).mockReturnValue(2);
    return { items: [], rankingVersion: 'hybrid-topics-v1' } as any;
  });
  await expect(listRecommendedPosts('home')).rejects.toThrow('Account changed');
});
