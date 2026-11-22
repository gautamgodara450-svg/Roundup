# Video-post compatibility

Code-side corrections (November 22, 2026):

- Resolve iOS `ph://` selections through CameraRoll before compression; never prepend `file://` to a Photos identifier. Photos may need a network download for an iCloud-only video. Inaccessible assets produce a recoverable selection error.
- Gallery video tiles use Photos thumbnails on iOS instead of treating asset identifiers as disk paths.
- The installed create-thumbnail iOS bridge expects a decoded local path. Android continues receiving its existing file/content URI. HTTPS streaming URLs are not rewritten.
- Native trimming receives a file URL on iOS and a local path on Android. Filenames containing spaces, percent signs and hashes retain their meaning.
- Compressed post videos no longer retain an original source path that could bypass the compressed output during upload.
- The compressor patch caps output at 30 fps on both platforms. Output is not upsampled from lower frame rates. Run the existing npm postinstall/patch-package step before CocoaPods installation.
- Info.plist includes the add-to-library usage description for Save to device.

## Still requires a Mac and physical iPhone

These changes have not been compiled or run in Xcode on Windows. Do not mark iOS support verified from JavaScript tests alone.

1. Install the locked npm dependencies, run `cd ios && bundle exec pod install`, then build the ServerChat target in Xcode with signing configured. If Bundler is not used on that Mac, use its configured CocoaPods installation.
2. Test local and iCloud-only clips with full and limited Photos access; denied permission must preserve the system-picker escape route.
3. Test portrait/landscape, MOV/HEVC/HDR and H.264 MP4 selections; confirm orientation, duration, thumbnails, trim, mute, speed and actual exported output on the device.
4. Upload single-video and mixed-media carousel posts. Confirm Mux playback in Home, Vids, profile and shared-post viewers, and that navigation pauses inactive playback.
5. Test chat video attachments and Save to device, including the initial Photos permission prompt.

This does not add unrestricted background uploading on iOS or certify all codecs. iOS can suspend JavaScript uploads when the app is backgrounded; native background-transfer work is a separate feature.

Upstream references: [CameraRoll](https://github.com/react-native-cameraroll/react-native-cameraroll), [Compressor](https://github.com/numandev1/react-native-compressor), [Thumbnail](https://github.com/souvik-ghosh/react-native-create-thumbnail), [Video Trim](https://maitrungduc1410.github.io/react-native-video-trim/guide/).
