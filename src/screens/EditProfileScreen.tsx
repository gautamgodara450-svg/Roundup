import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { View, StyleSheet, Image, ScrollView, KeyboardAvoidingView, Modal, NativeModules, Platform, Alert, GestureResponderEvent, Pressable, useWindowDimensions } from 'react-native';
import { Text, TextInput as NativeTextInput } from '../components/AppText';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { launchImageLibrary, type Asset } from 'react-native-image-picker';
import { usePreventRemove } from '@react-navigation/native';

import {
  Camera,
  Eye,
  Trash2,
  Check,
  RotateCcw,
  X,
} from 'lucide-react-native';
import { useAppActions, useAppProfile } from '../context/AppDataContext';
import { deleteAppwriteFile, getAppwriteFileIdFromViewUrl, getAppwriteFileViewUrl, uploadAppwriteFile } from '../services/appwrite';
import { getCurrentAppwriteUser } from '../services/appwriteAuth';
import { isUsernameAvailable } from '../services/appwriteProfile';
import { optimizeImageForUpload, releaseOptimizedImage } from '../services/mediaOptimization';
import CatAvatar from '../components/CatAvatar';
import MediaPickerSheet from '../components/MediaPickerSheet';
import ProfilePhotoPreview from '../components/ProfilePhotoPreview';
import MotionPressable from '../components/MotionPressable';
import useReducedMotion from '../hooks/useReducedMotion';
import ScreenHeader from '../components/ScreenHeader';
import useInputFocusRecovery from '../hooks/useInputFocusRecovery';
import RoundupSwitch from '../components/RoundupSwitch';
import { getShowMatureContent, saveShowMatureContent } from '../services/contentSafety';
import { POPUP_MENU_WIDTH, popupMenuHeight, popupMenuStyles } from '../theme/popupMenu';

import { useAppearance, type AppearanceColors } from '../context/AppearanceContext';

type AvatarDraft = {
  height: number;
  name?: string;
  type?: string;
  uri: string;
  width: number;
};

type CropPosition = { x: number; y: number };

const AVATAR_EDITOR_SIZE = 272;
const MIN_AVATAR_ZOOM = 1;
const MAX_AVATAR_ZOOM = 3;

const clamp = (value: number, minimum: number, maximum: number) =>
  Math.min(Math.max(value, minimum), maximum);

async function getImageDimensions(uri: string, width?: number, height?: number): Promise<{ width: number; height: number }> {
  if (width && height) return { width, height };
  return new Promise((resolve, reject) => {
    Image.getSize(
      uri,
      (resolvedWidth, resolvedHeight) => resolve({ width: resolvedWidth, height: resolvedHeight }),
      () => reject(new Error('This image could not be opened.')),
    );
  });
}

function cropAvatarImage(draft: AvatarDraft, position: CropPosition, zoom: number): Promise<string> {
  const avatarEditor = NativeModules.AvatarEditor as {
    crop?: (
      uri: string,
      offsetX: number,
      offsetY: number,
      options: {
        cropSize: number;
        previewHeight: number;
        previewWidth: number;
      },
    ) => Promise<string>;
  } | undefined;
  const builtInEditor = NativeModules.ImageEditingManager as {
    cropImage?: (
      uri: string,
      cropData: {
        offset: { x: number; y: number };
        size: { width: number; height: number };
        displaySize: { width: number; height: number };
        resizeMode: 'cover';
      },
      onSuccess: (uri: string) => void,
      onError: (error: string) => void,
    ) => void;
  } | undefined;

  const shortestSide = Math.min(draft.width, draft.height);
  const cropSide = Math.max(1, Math.round(shortestSide / zoom));
  const horizontalRoom = Math.max(0, (draft.width - cropSide) / 2);
  const verticalRoom = Math.max(0, (draft.height - cropSide) / 2);
  const offsetX = clamp(
    Math.round((draft.width - cropSide) / 2 + position.x * horizontalRoom),
    0,
    Math.max(0, draft.width - cropSide),
  );
  const offsetY = clamp(
    Math.round((draft.height - cropSide) / 2 + position.y * verticalRoom),
    0,
    Math.max(0, draft.height - cropSide),
  );

  if (avatarEditor?.crop) {
    return avatarEditor.crop(draft.uri, offsetX, offsetY, {
      cropSize: cropSide,
      previewHeight: draft.height,
      previewWidth: draft.width,
    });
  }

  if (builtInEditor?.cropImage) {
    return new Promise((resolve, reject) => {
      builtInEditor.cropImage!(
        draft.uri,
        {
          offset: { x: offsetX, y: offsetY },
          size: { width: cropSide, height: cropSide },
          displaySize: { width: 1080, height: 1080 },
          resizeMode: 'cover',
        },
        resolve,
        error => reject(new Error(error || 'Could not edit this photo.')),
      );
    });
  }

  return Promise.reject(new Error('Photo editor is not available on this device.'));
}

export default function EditProfileScreen({ navigation }: any) {
  const { theme } = useAppearance();
  const palette = theme.colors;
  const styles = React.useMemo(() => createStyles(palette), [palette]);
  const { profile } = useAppProfile();
  const { updateProfile } = useAppActions();
  const { bottom, top } = useSafeAreaInsets();
  const { width: screenWidth, height: screenHeight } = useWindowDimensions();
  const reduceMotion = useReducedMotion();

  const [name, setName] = useState(profile.name);
  const [username, setUsername] = useState(profile.username);
  const [bio, setBio] = useState(profile.bio);
  const [showMatureContent, setShowMatureContent] = useState(false);
  const [contentPreferenceReady, setContentPreferenceReady] = useState(false);
  const [contentPreferenceSaving, setContentPreferenceSaving] = useState(false);
  const [contentPreferenceError, setContentPreferenceError] = useState('');
  useEffect(() => {
    let active = true;
    getShowMatureContent().then(value => {
      if (active) { setShowMatureContent(value); setContentPreferenceReady(true); }
    }).catch(() => { if (active) setContentPreferenceError('Could not load content preference. Reopen this screen to retry.'); });
    return () => { active = false; };
  }, []);
  const changeMatureContent = async (value: boolean) => {
    if (!contentPreferenceReady || contentPreferenceSaving) return;
    setContentPreferenceSaving(true);
    setContentPreferenceError('');
    try { await saveShowMatureContent(value); setShowMatureContent(value); }
    catch { setContentPreferenceError('Could not save. Please try again.'); }
    finally { setContentPreferenceSaving(false); }
  };
  const nameInput = useRef<NativeTextInput>(null);
  const usernameInput = useRef<NativeTextInput>(null);
  const bioInput = useRef<NativeTextInput>(null);
  const [focusedField, setFocusedField] = useState<'name' | 'username' | 'bio' | null>(null);
  const dismissProfileInputs = useInputFocusRecovery([nameInput, usernameInput, bioInput], undefined, navigation);

  const [profileImage, setProfileImage] = useState(
    profile.avatar,
  );
  const [avatarDraft, setAvatarDraft] = useState<AvatarDraft | null>(null);
  const [cropPosition, setCropPosition] = useState<CropPosition>({ x: 0, y: 0 });
  const [cropZoom, setCropZoom] = useState(MIN_AVATAR_ZOOM);
  const [editorVisible, setEditorVisible] = useState(false);
  const [photoMenuVisible, setPhotoMenuVisible] = useState(false);
  const [photoMenuPosition, setPhotoMenuPosition] = useState({ left: 16, top: 120 });
  const [galleryVisible, setGalleryVisible] = useState(false);
  const [photoPreviewVisible, setPhotoPreviewVisible] = useState(false);
  const [applyingCrop, setApplyingCrop] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveCompleted, setSaveCompleted] = useState(false);
  const [avatarPreviewFailed, setAvatarPreviewFailed] = useState(false);
  const saveInFlightRef = useRef(false);
  const dirtyFieldsRef = useRef({ avatar: false, bio: false, name: false, username: false });
  const cropPositionRef = useRef<CropPosition>({ x: 0, y: 0 });
  const cropZoomRef = useRef(MIN_AVATAR_ZOOM);
  const panStartRef = useRef<CropPosition>({ x: 0, y: 0 });
  const panStartPointRef = useRef<{ x: number; y: number } | null>(null);
  const pinchStartDistanceRef = useRef<number | null>(null);
  const pinchStartZoomRef = useRef(MIN_AVATAR_ZOOM);

  const MAX_BIO = 150;

  const hasChanges = useMemo(() => {
    return (
      name !== profile.name ||
      username !== profile.username ||
      bio !== profile.bio ||
      profileImage !== profile.avatar
    );
  }, [bio, name, profile, profileImage, username]);

  usePreventRemove((hasChanges || saving) && !saveCompleted, ({ data }) => {
    if (saveInFlightRef.current) return;
    Alert.alert('Discard changes?', 'Your profile changes are not saved.', [
      { text: 'Keep editing', style: 'cancel' },
      { text: 'Discard', style: 'destructive', onPress: () => navigation.dispatch(data.action) },
    ]);
  });

  useEffect(() => {
    if (!dirtyFieldsRef.current.name) setName(profile.name);
    if (!dirtyFieldsRef.current.username) setUsername(profile.username);
    if (!dirtyFieldsRef.current.bio) setBio(profile.bio);
    if (!dirtyFieldsRef.current.avatar) setProfileImage(profile.avatar);
  }, [profile]);

  useEffect(() => setAvatarPreviewFailed(false), [profileImage]);

  useEffect(() => {
    cropPositionRef.current = cropPosition;
  }, [cropPosition]);

  useEffect(() => {
    cropZoomRef.current = cropZoom;
  }, [cropZoom]);

  const updatePhotoPan = useCallback((translationX: number, translationY: number) => {
    if (!avatarDraft) return;
    const cropSide = Math.min(avatarDraft.width, avatarDraft.height) / cropZoomRef.current;
    const horizontalRoom = (avatarDraft.width - cropSide) / 2;
    const verticalRoom = (avatarDraft.height - cropSide) / 2;
    setCropPosition({
      x: horizontalRoom > 0
        ? clamp(panStartRef.current.x - translationX * cropSide / AVATAR_EDITOR_SIZE / horizontalRoom, -1, 1)
        : 0,
      y: verticalRoom > 0
        ? clamp(panStartRef.current.y - translationY * cropSide / AVATAR_EDITOR_SIZE / verticalRoom, -1, 1)
        : 0,
    });
  }, [avatarDraft]);

  const handleEditorTouchStart = useCallback((event: GestureResponderEvent) => {
    const touches = event.nativeEvent.touches;
    if (touches.length > 1) {
      const [first, second] = touches;
      pinchStartDistanceRef.current = Math.hypot(first.pageX - second.pageX, first.pageY - second.pageY);
      pinchStartZoomRef.current = cropZoomRef.current;
      panStartPointRef.current = null;
      return;
    }
    const touch = touches[0];
    if (!touch) return;
    panStartRef.current = cropPositionRef.current;
    panStartPointRef.current = { x: touch.pageX, y: touch.pageY };
  }, []);

  const handleEditorTouchMove = useCallback((event: GestureResponderEvent) => {
    const touches = event.nativeEvent.touches;
    if (touches.length > 1) {
      const [first, second] = touches;
      const distance = Math.hypot(first.pageX - second.pageX, first.pageY - second.pageY);
      if (!pinchStartDistanceRef.current) {
        pinchStartDistanceRef.current = distance;
        pinchStartZoomRef.current = cropZoomRef.current;
      }
      setCropZoom(clamp(
        pinchStartZoomRef.current * (distance / pinchStartDistanceRef.current),
        MIN_AVATAR_ZOOM,
        MAX_AVATAR_ZOOM,
      ));
      return;
    }
    const touch = touches[0];
    if (touch && panStartPointRef.current) {
      updatePhotoPan(touch.pageX - panStartPointRef.current.x, touch.pageY - panStartPointRef.current.y);
    }
  }, [updatePhotoPan]);

  const handleEditorTouchEnd = useCallback(() => {
    pinchStartDistanceRef.current = null;
    panStartPointRef.current = null;
  }, []);

  const handleSave = async () => {
    if (saveInFlightRef.current) return;
    const normalizedUsername = username.trim().toLowerCase();
    if (name.trim().length < 2) {
      Alert.alert('Enter a name with at least 2 characters.');
      return;
    }
    if (!/^[a-z0-9._]{3,32}$/.test(normalizedUsername)) {
      Alert.alert('Username must be 3–32 characters and contain only letters, numbers, dots, or underscores.');
      return;
    }
    let uploadedAvatarFileId: string | undefined;
    let optimizedAvatar: Awaited<ReturnType<typeof optimizeImageForUpload>> | undefined;
    try {
      saveInFlightRef.current = true;
      setSaving(true);
      const currentUser = await getCurrentAppwriteUser();
      if (normalizedUsername !== profile.username.toLowerCase() && !(await isUsernameAvailable(normalizedUsername, currentUser.$id))) {
        throw new Error('This username is already taken. Try another one.');
      }
      optimizedAvatar = /^(file|content):/i.test(profileImage)
        ? await optimizeImageForUpload({ uri: profileImage, name: avatarDraft?.name, type: avatarDraft?.type })
        : undefined;
      if (optimizedAvatar) {
        uploadedAvatarFileId = (await uploadAppwriteFile(optimizedAvatar)).$id;
      }
      const avatar = uploadedAvatarFileId
        ? getAppwriteFileViewUrl(uploadedAvatarFileId)
        : profileImage;
      await updateProfile({
        avatar,
        bio: bio.trim(),
        name: name.trim(),
        username: normalizedUsername,
      });
      setSaveCompleted(true);
      dirtyFieldsRef.current = { avatar: false, bio: false, name: false, username: false };
      const previousAvatarFileId = getAppwriteFileIdFromViewUrl(profile.avatar);
      if (previousAvatarFileId && previousAvatarFileId !== uploadedAvatarFileId && avatar !== profile.avatar) {
        deleteAppwriteFile(previousAvatarFileId).catch(() => undefined);
      }
    } catch (error) {
      if (uploadedAvatarFileId) {
        await deleteAppwriteFile(uploadedAvatarFileId).catch(() => undefined);
      }
      Alert.alert(
        'Unable to update profile',
        error instanceof Error ? error.message : 'Please try again.',
      );
    } finally {
      saveInFlightRef.current = false;
      setSaving(false);
      await releaseOptimizedImage(optimizedAvatar);
    }
  };

  const handleBack = () => {
    if (saveInFlightRef.current) return;
    dismissProfileInputs();
    navigation.goBack();
  };

  useEffect(() => {
    if (saveCompleted) navigation.goBack();
  }, [navigation, saveCompleted]);

  const prepareProfilePhoto = async (asset?: Asset) => {
    if (!asset?.uri) return;
    let dimensions: { width: number; height: number };
    try {
      dimensions = await getImageDimensions(asset.uri, asset.width, asset.height);
    } catch {
      Alert.alert('Unable to edit image', 'This image could not be opened. Please select another photo.');
      return;
    }

    setAvatarDraft({
      height: dimensions.height,
      name: asset.fileName || 'profile-photo.jpg',
      type: asset.type || 'image/jpeg',
      uri: asset.uri,
      width: dimensions.width,
    });
    setCropPosition({ x: 0, y: 0 });
    setCropZoom(MIN_AVATAR_ZOOM);
    setEditorVisible(true);
  };

  const changeProfilePhoto = () => {
    launchImageLibrary({ mediaType: 'photo', quality: 0.8, maxHeight: 1920, maxWidth: 1920 }, response => {
      if (response.errorCode) {
        Alert.alert('Unable to select image', response.errorMessage);
        return;
      }
      prepareProfilePhoto(response.assets?.[0]).catch(() => undefined);
    });
  };

  const applyPhotoEdit = async () => {
    if (!avatarDraft) return;
    try {
      setApplyingCrop(true);
      let croppedUri: string;
      try {
        croppedUri = await cropAvatarImage(avatarDraft, cropPosition, cropZoom);
      } catch (error) {
        // Some Android builds do not expose the legacy image crop module.
        // Do not prevent a user from changing their profile photo in that
        // case; the standard avatar view still safely center-crops it.
        const message = error instanceof Error ? error.message : '';
        if (!/not available/i.test(message)) throw error;
        croppedUri = avatarDraft.uri;
      }
      dirtyFieldsRef.current.avatar = true;
      setProfileImage(croppedUri);
      setEditorVisible(false);
    } catch (error) {
      Alert.alert(
        'Unable to edit image',
        error instanceof Error ? error.message : 'Please choose another photo and try again.',
      );
    } finally {
      setApplyingCrop(false);
    }
  };

  const resetPhotoEdit = () => {
    setCropPosition({ x: 0, y: 0 });
    setCropZoom(MIN_AVATAR_ZOOM);
  };

  const dismissPhotoEditor = () => {
    if (!applyingCrop) setEditorVisible(false);
  };

  const previewImageStyle = useMemo(() => {
    if (!avatarDraft) return undefined;
    const cropSide = Math.min(avatarDraft.width, avatarDraft.height) / cropZoom;
    const originX = (avatarDraft.width - cropSide) / 2 + cropPosition.x * (avatarDraft.width - cropSide) / 2;
    const originY = (avatarDraft.height - cropSide) / 2 + cropPosition.y * (avatarDraft.height - cropSide) / 2;
    const scale = AVATAR_EDITOR_SIZE / cropSide;
    return {
      height: avatarDraft.height * scale,
      left: -originX * scale,
      top: -originY * scale,
      width: avatarDraft.width * scale,
    };
  }, [avatarDraft, cropPosition, cropZoom]);

  return (

    <SafeAreaView style={styles.container}>

      <KeyboardAvoidingView
        style={{ flex: 1 }}
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}>

        <ScrollView
          contentContainerStyle={styles.content}
          keyboardDismissMode="on-drag"
          keyboardShouldPersistTaps="always"
          showsVerticalScrollIndicator={false}>

          <ScreenHeader
            backgroundColor={palette.background}
            onBack={handleBack}
            title="Edit profile"
            rightWidth={44}
            right={<MotionPressable
              accessibilityRole="button"
              accessibilityLabel={saving ? 'Saving profile' : 'Save profile'}
              accessibilityState={{ busy: saving, disabled: !hasChanges || saving }}
              style={[styles.saveButton, (!hasChanges || saving) && styles.saveButtonDisabled]}
              disabled={!hasChanges || saving}
              onPress={handleSave}>
              <Check size={24} strokeWidth={2.5} color={palette.onSurface} />
            </MotionPressable>}
          />

          {/* Profile Photo */}

          <View testID="edit-profile-identity" style={styles.identityRow}>
            <MotionPressable
              accessibilityRole="button"
              accessibilityLabel="Profile photo options"
              style={styles.avatarButton}
              onPress={event => {
                dismissProfileInputs();
                const menuHeight = popupMenuHeight(profileImage ? 3 : 1);
                setPhotoMenuPosition({
                  left: Math.max(12, Math.min(event?.nativeEvent.pageX || 16, screenWidth - POPUP_MENU_WIDTH - 12)),
                  top: Math.max(top + 8, Math.min((event?.nativeEvent.pageY || top + 100) + 8, screenHeight - bottom - menuHeight - 12)),
                });
                setPhotoMenuVisible(true);
              }}>
              {profileImage && !avatarPreviewFailed ? (
                <Image
                  onError={() => setAvatarPreviewFailed(true)}
                  source={{ uri: profileImage }}
                  style={styles.avatar}
                />
              ) : (
                <CatAvatar seed={username || name} size={96} />
              )}
              <View pointerEvents="none" style={styles.cameraButton}>
                <Camera size={16} color={palette.onPrimary} />
              </View>
            </MotionPressable>
          <View style={styles.identityFields}>
                    {/* Name */}

          <Pressable accessible={false} style={styles.identityField} onPress={() => nameInput.current?.focus()}>
          <Text style={styles.fieldLabel}>Name</Text>
          <NativeTextInput
            ref={nameInput}
            accessibilityLabel="Name"
            autoCapitalize="words"
            autoComplete="name"
            returnKeyType="next"
            submitBehavior="submit"
            onSubmitEditing={() => usernameInput.current?.focus()}
            onPressIn={() => nameInput.current?.focus()}
            onFocus={() => setFocusedField('name')}
            onBlur={() => setFocusedField(null)}
            placeholder="Name"
            placeholderTextColor={palette.onSurfaceVariant}
            selectionColor={palette.primary}
            underlineColorAndroid="transparent"
            value={name}
            onChangeText={text => {
              dirtyFieldsRef.current.name = text !== profile.name;
              setName(text);
            }}
            style={[styles.input, focusedField === 'name' && styles.focusedInput]}
            maxLength={40}
          />
          </Pressable>

          {/* Username */}

          <Pressable accessible={false} style={styles.identityField} onPress={() => usernameInput.current?.focus()}>
          <Text style={styles.fieldLabel}>Username</Text>
          <View style={styles.usernameBox}>
          <View pointerEvents="none" style={styles.usernamePrefix}>
            <Text accessible={false} style={styles.usernamePrefixText}>@</Text>
          </View>
          <NativeTextInput
            ref={usernameInput}
            accessibilityLabel="Username"
            autoComplete="username"
            returnKeyType="next"
            submitBehavior="submit"
            onSubmitEditing={() => bioInput.current?.focus()}
            onPressIn={() => usernameInput.current?.focus()}
            onFocus={() => setFocusedField('username')}
            onBlur={() => setFocusedField(null)}
            placeholder="Username"
            placeholderTextColor={palette.onSurfaceVariant}
            selectionColor={palette.primary}
            underlineColorAndroid="transparent"
            value={username}
            onChangeText={(text) =>
              {
              const normalized = text
                .toLowerCase()
                .replace(/[^a-z0-9._]/g, '');
              dirtyFieldsRef.current.username = normalized !== profile.username;
              setUsername(
                normalized
              );
              }
            }
            autoCapitalize="none"
            autoCorrect={false}
            style={[styles.input, styles.usernameInput, focusedField === 'username' && styles.focusedInput]}
            maxLength={32}
          />
          </View>
          <Text numberOfLines={2} style={styles.helperText}>
            {'Letters, numbers, _ and . only.\nNo spaces or other symbols.'}
          </Text>
          </Pressable>

          </View>
          </View>

          {/* Bio */}

          <Pressable accessible={false} style={styles.fieldTarget} onPress={() => bioInput.current?.focus()}>
          <Text style={styles.fieldLabel}>Introduce yourself</Text>
          <View testID="edit-profile-bio-box" style={styles.bioBox}>
          <NativeTextInput
            ref={bioInput}
            accessibilityLabel="Bio"
            onPressIn={() => bioInput.current?.focus()}
            placeholder="A little about you"
            onFocus={() => setFocusedField('bio')}
            onBlur={() => setFocusedField(null)}
            placeholderTextColor={palette.onSurfaceVariant}
            selectionColor={palette.primary}
            underlineColorAndroid="transparent"
            value={bio}
            onChangeText={(text) => {
              if (text.length <= MAX_BIO) {
                dirtyFieldsRef.current.bio = text !== profile.bio;
                setBio(text);
              }
            }}
            multiline
            submitBehavior="newline"
            numberOfLines={3}
            textAlignVertical="top"
            style={[styles.input, styles.bioInput, focusedField === 'bio' && styles.focusedInput]}
            maxLength={MAX_BIO}
          />
          <View pointerEvents="none" style={styles.counter}>
            <Text style={styles.counterText}>{bio.length}/{MAX_BIO}</Text>
          </View>
          </View>
          </Pressable>

          <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingVertical: 16, gap: 12 }}>
            <View style={{ flex: 1 }}>
              <Text style={styles.fieldLabel}>Show mature content</Text>
              <Text style={{ color: palette.onSurfaceVariant, fontSize: 12 }}>Off by default. Only enable if you are 18 or older.</Text>
            </View>
            <RoundupSwitch accessibilityLabel="Show mature content" value={showMatureContent}
              disabled={!contentPreferenceReady || contentPreferenceSaving} onValueChange={changeMatureContent} />
          </View>
          {!!contentPreferenceError && <Text accessibilityRole="alert" style={{ color: palette.error, fontSize: 12 }}>{contentPreferenceError}</Text>}
                  </ScrollView>

      </KeyboardAvoidingView>

      {photoMenuVisible ? (
        <Modal
          animationType="none"
          onRequestClose={() => setPhotoMenuVisible(false)}
          statusBarTranslucent
          transparent
          visible>
          <View style={styles.photoMenuBackdrop}>
            <Pressable
              accessibilityLabel="Close profile photo options"
              accessibilityRole="button"
              onPress={() => setPhotoMenuVisible(false)}
              style={StyleSheet.absoluteFill}
            />
            <View testID="profile-photo-menu" accessibilityViewIsModal style={[styles.photoMenuSheet, photoMenuPosition]}>
              <MotionPressable
                accessibilityLabel="Change profile photo"
                accessibilityRole="button"
                onPress={() => {
                  setPhotoMenuVisible(false);
                  requestAnimationFrame(() => setGalleryVisible(true));
                }}
                style={styles.photoMenuAction}>
                <Camera size={18} color={palette.onSurface} />
                <Text style={styles.photoMenuActionText}>Change photo</Text>
              </MotionPressable>
              {profileImage ? (
                <>
                  <MotionPressable
                    accessibilityLabel="View profile photo"
                    accessibilityRole="button"
                    onPress={() => {
                      setPhotoMenuVisible(false);
                      requestAnimationFrame(() => setPhotoPreviewVisible(true));
                    }}
                    style={styles.photoMenuAction}>
                    <Eye size={18} color={palette.onSurface} />
                    <Text style={styles.photoMenuActionText}>View photo</Text>
                  </MotionPressable>
                  <View style={styles.photoMenuDivider} />
                  <MotionPressable
                    accessibilityLabel="Remove profile photo"
                    accessibilityRole="button"
                    onPress={() => {
                      setPhotoMenuVisible(false);
                      dirtyFieldsRef.current.avatar = true;
                      setAvatarDraft(null);
                      setProfileImage('');
                    }}
                    style={styles.photoMenuAction}>
                    <Trash2 size={18} color={palette.error} />
                    <Text style={styles.photoMenuRemoveText}>Remove photo</Text>
                  </MotionPressable>
                </>
              ) : null}
            </View>
          </View>
        </Modal>
      ) : null}

      {galleryVisible ? <MediaPickerSheet
        actionLabel="Use photo"
        maxSelection={1}
        photoOnly
        visible={galleryVisible}
        onClose={() => setGalleryVisible(false)}
        onContinue={assets => {
          setGalleryVisible(false);
          prepareProfilePhoto(assets[0]).catch(() => undefined);
        }}
        onUseSystemPicker={() => {
          setGalleryVisible(false);
          requestAnimationFrame(changeProfilePhoto);
        }}
      /> : null}
      <ProfilePhotoPreview
        visible={photoPreviewVisible}
        uri={profileImage}
        name={username || name}
        onClose={() => setPhotoPreviewVisible(false)}
      />

      <Modal
        animationType={reduceMotion ? 'none' : 'slide'}
        transparent
        visible={editorVisible}
        onRequestClose={dismissPhotoEditor}>
        <View style={styles.editorBackdrop}>
          <Pressable accessibilityLabel="Dismiss photo editor" accessibilityRole="button" onPress={dismissPhotoEditor} style={StyleSheet.absoluteFill} />
          <View accessibilityViewIsModal style={[styles.editorSheet, { paddingBottom: Math.max(bottom, 24) }]}>
            <View style={styles.editorHeader}>
              <MotionPressable
                accessibilityLabel="Cancel photo edit"
                accessibilityRole="button"
                accessibilityState={{ disabled: applyingCrop }}
                disabled={applyingCrop}
                hitSlop={10}
                onPress={dismissPhotoEditor}>
                <X color={palette.onSurface} size={24} />
              </MotionPressable>
              <Text style={styles.editorTitle}>Adjust photo</Text>
              <MotionPressable
                accessibilityLabel="Apply photo edit"
                accessibilityRole="button"
                accessibilityState={{ busy: applyingCrop, disabled: applyingCrop }}
                disabled={applyingCrop}
                hitSlop={10}
                onPress={applyPhotoEdit}>
                <Check color={applyingCrop ? palette.onSurfaceVariant : palette.onSurface} size={25} strokeWidth={3} />
              </MotionPressable>
            </View>

            <Text style={styles.editorHint}>Drag to reposition or pinch with two fingers to zoom.</Text>

            <View
              style={styles.cropFrame}
              onTouchEnd={handleEditorTouchEnd}
              onTouchMove={handleEditorTouchMove}
              onTouchStart={handleEditorTouchStart}>
              {avatarDraft && previewImageStyle ? (
                <Image source={{ uri: avatarDraft.uri }} style={[styles.cropPreview, previewImageStyle]} />
              ) : null}
              <View pointerEvents="none" style={styles.cropGuide} />
            </View>

            <View style={styles.editorControls}>
              <MotionPressable
                accessibilityLabel="Reset photo edit"
                accessibilityRole="button"
                accessibilityState={{ disabled: applyingCrop }}
                disabled={applyingCrop}
                style={styles.editorControl}
                onPress={resetPhotoEdit}>
                <RotateCcw color={palette.onSurface} size={19} />
              </MotionPressable>
            </View>
          </View>
        </View>
      </Modal>

    </SafeAreaView>

  );

}

const createStyles = (palette: AppearanceColors) => {
  const menu = popupMenuStyles(palette);
  return StyleSheet.create({

  container: {
    flex: 1,
    backgroundColor: palette.background,
  },

  content: {
    paddingBottom: 36,
  },

  saveButton: {
    alignItems: 'center',
    minHeight: 44,
    minWidth: 44,
    justifyContent: 'center',
  },
  saveButtonDisabled: { opacity: 0.4 },

  identityRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 16,
    marginHorizontal: 18,
    marginTop: 20,
    marginBottom: 4,
  },
  identityFields: { flex: 1, minWidth: 0 },
  identityField: { marginBottom: 12 },

  avatar: {
    width: 96,
    height: 96,
    borderRadius: 48,
  },

  avatarButton: { height: 96, width: 96, flexShrink: 0 },

  cameraButton: {
    position: 'absolute',
    bottom: 0,
    right: 0,

    width: 28,
    height: 28,
    borderRadius: 14,

    backgroundColor: palette.primary,

    justifyContent: 'center',
    alignItems: 'center',

    borderWidth: 2,
    borderColor: palette.background,
  },

  photoMenuBackdrop: { flex: 1 },
  photoMenuSheet: menu.menu,
  photoMenuAction: menu.item,
  photoMenuActionText: menu.label,
  photoMenuRemoveText: { ...menu.label, color: palette.error },
  photoMenuDivider: menu.divider,

  fieldTarget: { marginHorizontal: 18 },
  fieldLabel: { color: palette.onSurfaceVariant, fontSize: 13, marginBottom: 6, marginLeft: 4 },
  input: {
    backgroundColor: palette.background,
    minHeight: 50,
    fontSize: 16,
    color: palette.onSurface,
    borderWidth: 1,
    borderColor: palette.outline,
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 12,
  },
  focusedInput: { borderColor: palette.primary },
  usernameBox: { position: 'relative' },
  usernameInput: { paddingLeft: 36 },
  usernamePrefix: { position: 'absolute', left: 14, top: 0, bottom: 0, justifyContent: 'center', zIndex: 1 },
  usernamePrefixText: { color: palette.onSurfaceVariant, fontSize: 16, fontWeight: '600' },

  helperText: {
    marginLeft: 4,
    marginTop: 5,
    fontSize: 11,
    lineHeight: 14,
    color: palette.onSurfaceVariant,
  },

  bioBox: { position: 'relative' },
  bioInput: {
    backgroundColor: palette.background,
    minHeight: 96,
    maxHeight: 130,
    fontSize: 16,
    lineHeight: 23,
    paddingTop: 12,
    paddingBottom: 30,
  },

  counter: {
    position: 'absolute',
    right: 12,
    bottom: 8,
  },
  counterText: {
    fontSize: 11,
    color: palette.onSurfaceVariant,
  },

  editorBackdrop: {
    alignItems: 'center',
    backgroundColor: palette.backdrop,
    flex: 1,
    justifyContent: 'flex-end',
  },

  editorSheet: {
    alignItems: 'center',
    backgroundColor: palette.elevation.level2,
    borderTopLeftRadius: 28,
    borderTopRightRadius: 28,
    paddingHorizontal: 20,
    paddingTop: 18,
    width: '100%',
  },

  editorHeader: {
    alignItems: 'center',
    flexDirection: 'row',
    justifyContent: 'space-between',
    width: '100%',
  },

  editorTitle: {
    color: palette.onSurface,
    fontSize: 18,
    fontWeight: '800',
  },

  editorHint: {
    color: palette.onSurfaceVariant,
    fontSize: 13,
    marginBottom: 20,
    marginTop: 10,
    textAlign: 'center',
  },

  cropFrame: {
    backgroundColor: palette.secondaryContainer,
    borderRadius: AVATAR_EDITOR_SIZE / 2,
    height: AVATAR_EDITOR_SIZE,
    overflow: 'hidden',
    width: AVATAR_EDITOR_SIZE,
  },

  cropPreview: {
    position: 'absolute',
  },

  cropGuide: {
    borderColor: 'rgba(255,255,255,0.88)',
    borderRadius: AVATAR_EDITOR_SIZE / 2,
    borderWidth: 1.5,
    height: AVATAR_EDITOR_SIZE,
    width: AVATAR_EDITOR_SIZE,
  },

  editorControls: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: 12,
    justifyContent: 'center',
    marginTop: 20,
  },

  editorControl: {
    alignItems: 'center',
    backgroundColor: palette.secondaryContainer,
    borderRadius: 22,
    height: 44,
    justifyContent: 'center',
    width: 44,
  },

});
};
