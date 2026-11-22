module.exports = {
  preset: '@react-native/jest-preset',
  setupFilesAfterEnv: [
    '<rootDir>/node_modules/react-native-gesture-handler/jestSetup.js',
  ],
  moduleNameMapper: {
    '^lucide-react-native$': '<rootDir>/__mocks__/lucide-react-native.js',
    '^react-native-blob-util$': '<rootDir>/__mocks__/react-native-blob-util.js',
    '^react-native-compressor$': '<rootDir>/__mocks__/react-native-compressor.js',
  },
  transform: {
    '^.+\\.(js|ts|tsx|mjs)$': 'babel-jest',
    '^.+\\.(bmp|gif|jpg|jpeg|mp4|png|psd|svg|webp)$': require.resolve(
      '@react-native/jest-preset/jest/assetFileTransformer.js',
    ),
  },
  transformIgnorePatterns: [
    'node_modules/(?!((jest-)?react-native|@react-native(-community|-async-storage)?|react-native-.*|@react-navigation|@gorhom|lucide-react-native)/)',
  ],
};
