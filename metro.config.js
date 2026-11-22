const { getDefaultConfig, mergeConfig } = require('@react-native/metro-config');

/**
 * Metro configuration
 * https://reactnative.dev/docs/metro
 *
 * @type {import('@react-native/metro-config').MetroConfig}
 */
const config = {
  // Watchman is not available/reliable on this Windows setup. Let Metro use
  // its Node filesystem crawler so bundle requests do not stall indefinitely.
  resolver: {
    useWatchman: false,
    // npm left these two removed native packages in hidden temporary folders
    // because their old Android binaries were locked by Gradle on Windows.
    // They are not application dependencies; excluding them keeps Metro from
    // crawling their generated C++ trees and stalling the first JS bundle.
    blockList: [
      /node_modules[\\/]\.react-native-compressor-DHpBf2x3[\\/].*/,
      /node_modules[\\/]\.react-native-nitro-modules-ixgb0YFu[\\/].*/,
      /[\\/]\.git[\\/].*/,
      /[\\/]android[\\/]\.gradle[\\/].*/,
      /[\\/]android[\\/]\.kotlin[\\/].*/,
      /[\\/]android[\\/]build[\\/].*/,
      /[\\/]android[\\/]app[\\/]build[\\/].*/,
      /[\\/]android[\\/]app[\\/]\.cxx[\\/].*/,
      /[\\/]ios[\\/]Pods[\\/].*/,
    ],
  },
};

module.exports = mergeConfig(getDefaultConfig(__dirname), config);
