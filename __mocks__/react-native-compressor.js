const passthroughCompress = jest.fn(async uri => uri);

module.exports = {
  Image: {
    compress: passthroughCompress,
  },
  Video: {
    compress: passthroughCompress,
    cancelCompression: jest.fn(),
  },
  getVideoMetaData: jest.fn(async () => ({
    duration: 1,
    extension: 'mp4',
    height: 1080,
    size: 1,
    width: 1080,
  })),
};
