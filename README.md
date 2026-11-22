# Roundup

Roundup is a bare React Native social app for Android and iOS. It combines a
paginated social feed, Vids, direct messages, comments, follows, private
profiles, notifications, moderation tools, and an opt-in Nearby experience.

The mobile app uses Appwrite Auth, TablesDB, Realtime, Functions, and Storage.
Feed video is uploaded directly to Mux through short-lived upload URLs created
by the Appwrite Function. Firebase Cloud Messaging is used only for device push
delivery; Firebase is not the application database or media store.

## Local configuration

Copy `.env.example` to `.env` and replace only the public Appwrite identifiers:

```dotenv
APPWRITE_ENDPOINT=https://sgp.cloud.appwrite.io/v1
APPWRITE_PROJECT_ID=your_project_id
APPWRITE_MEDIA_BUCKET_ID=media
APPWRITE_DATABASE_ID=roundup
APPWRITE_MESSAGE_FUNCTION_ID=send_roundup_push
```

Never put an Appwrite API key, Firebase Admin service-account JSON, Mux token,
or Mux signing private key in the mobile `.env`. Server credentials belong only
in the Appwrite Function environment.

Install dependencies with `npm install`, then start Metro with:

```sh
npm start
```

For a connected Android development device, use `npm run android:device` in a
second terminal. iOS requires macOS/Xcode and `bundle exec pod install` after
native dependency changes.

## Verification

Run the lightweight checks while developing:

```sh
npm run verify
npm test -- --runInBand
```

`npm run verify` validates the mobile-to-Function action contract, confirms all
Function tables are documented, checks that the named deployment archive is
current, then runs TypeScript and ESLint. Native Android/iOS release builds are
intentionally a final release gate rather than part of every source edit.

## Backend deployment

The authoritative Appwrite table, index, permission, Storage, Function event,
Firebase/APNs, Mux signing, and release checklist is in
[`docs/APPWRITE_PRODUCTION_SETUP.md`](docs/APPWRITE_PRODUCTION_SETUP.md).

Deploy the exact Function archive named there and make that deployment active.
Do not enable public Function execution. Keep the documented narrow event list;
a broad database trigger wastes executions and can recursively wake the
Function for unrelated writes.

## Release notes

- Android release signing values must come from an external Gradle/CI secret
  store. Debug signing is not a production release path.
- iOS uses bundle identifier `com.roundup.app`; its Firebase iOS app, APNs key,
  Appwrite platform, and provisioning profile must use the same identifier.
- Nearby publishes precise location only after explicit in-app opt-in and only
  while Roundup is in use. It does not run a persistent Android foreground
  service.
- Existing public Mux playback IDs require the coordinated migration described
  in the production setup guide before private-account video is enabled.
