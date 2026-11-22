const mockExecute = jest.fn();
jest.mock('../src/services/appwrite', () => ({ executeAppwriteFunction: (...args: unknown[]) => mockExecute(...args) }));
import { createSupportRequest } from '../src/services/appwriteSupport';

beforeEach(() => mockExecute.mockReset());

test('requires confirmation and request ID before reporting support submission', async () => {
  mockExecute.mockResolvedValueOnce({ submitted: false });
  await expect(createSupportRequest({ category: 'bug', subject: 'Bug', message: 'Something went wrong' })).rejects.toThrow('could not be confirmed');
  mockExecute.mockResolvedValueOnce({ submitted: true, requestId: 'request-1' });
  await expect(createSupportRequest({ category: 'bug', subject: ' Bug ', message: ' Something went wrong ' })).resolves.toEqual({ submitted: true, requestId: 'request-1' });
  expect(mockExecute).toHaveBeenLastCalledWith(expect.any(String), { action: 'create_support_request', category: 'bug', subject: 'Bug', message: 'Something went wrong' });
});
