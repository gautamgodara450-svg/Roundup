const ReactNativeBlobUtil = {
  MediaCollection: {
    copyToInternal: jest.fn(async (_uri, path) => path),
  },
  fs: {
    dirs: { CacheDir: '/tmp', DocumentDir: '/documents' },
    exists: jest.fn(async () => false),
    readFile: jest.fn(async () => ''),
    stat: jest.fn(async () => ({ path: '/tmp/mock-file', size: 0 })),
    unlink: jest.fn(async () => undefined),
    writeFile: jest.fn(async () => undefined),
  },
  fetch: jest.fn(),
  wrap: jest.fn(path => path),
};

module.exports = ReactNativeBlobUtil;
module.exports.default = ReactNativeBlobUtil;
