const fs = require('fs');
const path = require('path');

const pickerPath = path.join(
  __dirname,
  '..',
  'node_modules',
  'react-native-image-picker',
  'android',
  'src',
  'main',
  'java',
  'com',
  'imagepicker',
  'ImagePickerModuleImpl.java',
);
const source = fs.readFileSync(pickerPath, 'utf8');
const marker = '// Roundup: use Android Photo Picker mixed multi-select.';

if (source.includes(marker)) process.exit(0);

const libraryMethod = / {4}public void launchImageLibrary\(final ReadableMap options, final Callback callback\) \{[\s\S]*?\n {4}\}\n\n {4}void onAssetsObtained/;
const replacement = `    public void launchImageLibrary(final ReadableMap options, final Callback callback) {
        final Activity currentActivity = this.reactContext.getCurrentActivity();
        if (currentActivity == null) {
            callback.invoke(getErrorMap(errOthers, "Activity error"));
            return;
        }

        this.callback = callback;
        this.options = new Options(options);

        ${marker}
        final boolean isPhoto = this.options.mediaType.equals(mediaTypePhoto);
        final boolean isVideo = this.options.mediaType.equals(mediaTypeVideo);
        final PickVisualMediaRequest request = new PickVisualMediaRequest.Builder()
            .setMediaType(isPhoto
                ? PickVisualMedia.ImageOnly.INSTANCE
                : isVideo
                    ? PickVisualMedia.VideoOnly.INSTANCE
                    : PickVisualMedia.ImageAndVideo.INSTANCE)
            .build();
        final Intent libraryIntent;
        if (this.options.selectionLimit == 1) {
            libraryIntent = new PickVisualMedia().createIntent(this.reactContext, request);
        } else {
            final PickMultipleVisualMedia picker = this.options.selectionLimit > 1
                ? new PickMultipleVisualMedia(this.options.selectionLimit)
                : new PickMultipleVisualMedia();
            libraryIntent = picker.createIntent(this.reactContext, request);
        }
        try {
            currentActivity.startActivityForResult(libraryIntent, REQUEST_LAUNCH_LIBRARY);
        } catch (ActivityNotFoundException e) {
            callback.invoke(getErrorMap(errOthers, e.getMessage()));
            this.callback = null;
        }
    }

    void onAssetsObtained`;

if (!libraryMethod.test(source)) {
  throw new Error('Unsupported react-native-image-picker source.');
}

fs.writeFileSync(pickerPath, source.replace(libraryMethod, replacement));
