const mockExecute = jest.fn();
jest.mock('../src/services/appwrite', () => ({ executeAppwriteFunction: (...args: unknown[]) => mockExecute(...args) }));
import { deleteCurrentAccount, getAccountDeletionRequest, requestAccountDeletion } from '../src/services/appwriteAccountDeletion';

beforeEach(() => mockExecute.mockReset());

test('only reports a deletion request submitted after server confirmation', async () => {
  mockExecute.mockResolvedValueOnce({ requested: false });
  await expect(requestAccountDeletion()).rejects.toThrow('could not be confirmed');
  mockExecute.mockResolvedValueOnce({ requested: true, requestId: 'request-1', status: 'open' });
  await expect(requestAccountDeletion()).resolves.toMatchObject({ requested: true, requestId: 'request-1' });
});

test('direct deletion requires server acceptance of automatic cleanup, not a legacy request', async () => {
  mockExecute.mockResolvedValueOnce({ requested: true, requestId: 'request-1', status: 'open' });
  await expect(deleteCurrentAccount()).rejects.toThrow('could not be started');
  mockExecute.mockResolvedValueOnce({ requested: true, deleting: true, requestId: 'request-1', status: 'queued' });
  await expect(deleteCurrentAccount()).resolves.toMatchObject({ deleting: true });
  expect(mockExecute).toHaveBeenLastCalledWith(expect.any(String), { action: 'delete_account', confirmDeletion: true });
});

test('rejects an invalid deletion status instead of assuming no request exists', async () => {
  mockExecute.mockResolvedValueOnce({});
  await expect(getAccountDeletionRequest()).rejects.toThrow('Could not verify');
  mockExecute.mockResolvedValueOnce({ requested: false });
  await expect(getAccountDeletionRequest()).resolves.toEqual({ requested: false });
});
