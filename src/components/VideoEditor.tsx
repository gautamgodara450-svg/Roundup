import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Animated, Alert, Image, Keyboard, KeyboardAvoidingView, Modal, PanResponder, Platform, Pressable, StyleSheet, useWindowDimensions, View } from 'react-native';
import { Text, TextInput } from './AppText';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { Gauge, Play, RotateCcw, Type, Volume2, VolumeX, X } from 'lucide-react-native';
import Video, { type VideoRef } from 'react-native-video';
import { Layout, roundupDarkTheme } from '../theme';
import MotionPressable from './MotionPressable';
import RoundupStatusBar from './RoundupStatusBar';
import useReducedMotion from '../hooks/useReducedMotion';
import { loadVideoTimelineFrames, VIDEO_TIMELINE_FRAME_COUNT } from '../services/videoTimelineFrames';
import {
  encodeVideoOverlays,
  videoOverlayBackgroundStyle,
  videoOverlayFontStyle,
  VIDEO_OVERLAY_BACKGROUNDS,
  VIDEO_OVERLAY_FONTS,
  VIDEO_OVERLAY_TEXT_LIMIT,
  type VideoOverlayBackground,
  type VideoOverlayFont,
  type VideoOverlay,
} from '../utils/videoOverlay';

const palette = roundupDarkTheme.colors;

type Props = {
  initialAspectRatio?: number;
  onBack: () => void;
  onNext: (settings: VideoEditSettings) => void;
  uri: string;
  visible: boolean;
};

export type VideoEditSettings = {
  duration: number;
  muted: boolean;
  overlayText: string;
  rate: number;
  trimEnd: number;
  trimStart: number;
};

const MIN_CLIP_SECONDS = 0.25;
const clamp = (value: number, minimum: number, maximum: number) =>
  Math.min(maximum, Math.max(minimum, value));
const formatTime = (seconds: number) => {
  const safe = Math.max(0, seconds || 0);
  return `${Math.floor(safe / 60)}:${String(Math.floor(safe % 60)).padStart(2, '0')}`;
};

function EditTimeline({
  currentTime,
  duration,
  frames,
  onChange,
  onInteractionEnd,
  onInteractionStart,
  trimEnd,
  trimStart,
}: {
  currentTime: number;
  duration: number;
  frames: string[];
  onChange: (kind: 'end' | 'playhead' | 'start', seconds: number) => void;
  onInteractionEnd: () => void;
  onInteractionStart: () => void;
  trimEnd: number;
  trimStart: number;
}) {
  const [width, setWidth] = useState(0);
  const dragMode = useRef<'end' | 'playhead' | 'start'>('playhead');
  const onChangeRef = useRef(onChange);
  const onInteractionEndRef = useRef(onInteractionEnd);
  const onInteractionStartRef = useRef(onInteractionStart);
  const trimEndRef = useRef(trimEnd);
  const trimStartRef = useRef(trimStart);
  onChangeRef.current = onChange;
  onInteractionEndRef.current = onInteractionEnd;
  onInteractionStartRef.current = onInteractionStart;
  trimEndRef.current = trimEnd;
  trimStartRef.current = trimStart;
  const effectiveDuration = Math.max(duration, MIN_CLIP_SECONDS);
  const toSeconds = useCallback((x: number) =>
    clamp(x / Math.max(1, width), 0, 1) * effectiveDuration, [effectiveDuration, width]);
  const toX = useCallback((seconds: number) =>
    clamp(seconds / effectiveDuration, 0, 1) * width, [effectiveDuration, width]);
  const gestureStartX = useRef(0);
  const trimOrigin = useRef(0);
  const progressResponder = useMemo(() => PanResponder.create({
    onStartShouldSetPanResponder: () => true,
    onMoveShouldSetPanResponder: () => true,
    onPanResponderGrant: event => {
      onInteractionStartRef.current();
      gestureStartX.current = clamp(event.nativeEvent.locationX, 0, width);
      onChangeRef.current('playhead', toSeconds(gestureStartX.current));
    },
    onPanResponderMove: (_, gesture) => {
      onChangeRef.current('playhead', toSeconds(gestureStartX.current + gesture.dx));
    },
    onPanResponderRelease: () => onInteractionEndRef.current(),
    onPanResponderTerminate: () => onInteractionEndRef.current(),
    onPanResponderTerminationRequest: () => false,
  }), [toSeconds, width]);
  const trimResponder = useMemo(() => PanResponder.create({
    onStartShouldSetPanResponder: () => true,
    onMoveShouldSetPanResponder: () => true,
    onPanResponderGrant: event => {
      onInteractionStartRef.current();
      const x = clamp(event.nativeEvent.locationX, 0, width);
      gestureStartX.current = x;
      const startDistance = Math.abs(x - toX(trimStartRef.current));
      const endDistance = Math.abs(x - toX(trimEndRef.current));
      dragMode.current = startDistance <= endDistance ? 'start' : 'end';
      trimOrigin.current = dragMode.current === 'start' ? trimStartRef.current : trimEndRef.current;
    },
    onPanResponderMove: (_, gesture) => {
      onChangeRef.current(dragMode.current, trimOrigin.current + (gesture.dx / Math.max(1, width)) * effectiveDuration);
    },
    onPanResponderRelease: (_, gesture) => {
      if (Math.abs(gesture.dx) < 2) onChangeRef.current(dragMode.current, toSeconds(gestureStartX.current));
      onInteractionEndRef.current();
    },
    onPanResponderTerminate: () => onInteractionEndRef.current(),
    onPanResponderTerminationRequest: () => false,
  }), [effectiveDuration, toSeconds, toX, width]);
  const startX = toX(trimStart);
  const endX = toX(trimEnd);
  const playheadX = toX(clamp(currentTime, trimStart, trimEnd));
  return (
    <View onLayout={event => setWidth(event.nativeEvent.layout.width)} style={styles.timelineGroup}>
      <View accessibilityLabel="Video playback progress" accessibilityRole="adjustable" style={styles.progressTouch} {...progressResponder.panHandlers}>
        <View pointerEvents="none" style={styles.progressRail}>
          <View style={[styles.progressFill, { width: playheadX }]} />
          <View style={[styles.progressThumb, { left: clamp(playheadX - 6, 0, Math.max(0, width - 12)) }]} />
        </View>
      </View>
      <View style={styles.trimHeading}>
        <Text style={styles.trimLabel}>Trim clip</Text>
        <Text style={styles.trimLength}>{formatTime(trimEnd - trimStart)} selected</Text>
      </View>
      <View accessibilityLabel="Drag either end to trim video" accessibilityRole="adjustable" style={styles.trimTouch} {...trimResponder.panHandlers}>
        <View pointerEvents="none" style={styles.trimRail}>
          <View style={styles.trimFrames}>
            {Array.from({ length: VIDEO_TIMELINE_FRAME_COUNT }, (_, index) => frames[index] ? (
              <Image key={index} resizeMode="cover" source={{ uri: frames[index] }} style={styles.trimFrame} />
            ) : <View key={index} style={[styles.trimFrame, styles.trimFramePlaceholder]} />)}
          </View>
          <View style={[styles.trimOutside, { width: startX }]} />
          <View style={[styles.trimOutside, { left: endX, right: 0 }]} />
          <View style={[styles.trimSelected, { left: startX, width: Math.max(0, endX - startX) }]} />
          <View style={[styles.trimHandle, { left: clamp(startX - 5, 0, Math.max(0, width - 10)) }]} />
          <View style={[styles.trimHandle, { left: clamp(endX - 5, 0, Math.max(0, width - 10)) }]} />
          <View style={[styles.trimPlayhead, { left: clamp(playheadX - 1, 0, Math.max(0, width - 2)) }]} />
        </View>
      </View>
    </View>
  );
}

type EditorTextLayer = VideoOverlay & { id: number };

function DraggableVideoText({
  frame,
  layer,
  onMove,
  onPauseChange,
  onRemove,
  onSelect,
  paused,
  selected,
}: {
  frame: { width: number; height: number };
  layer: EditorTextLayer;
  onMove: (id: number, x: number, y: number) => void;
  onPauseChange: (paused: boolean) => void;
  onRemove: (id: number) => void;
  onSelect: (id: number) => void;
  paused: boolean;
  selected: boolean;
}) {
  const [size, setSize] = useState({ width: 0, height: 0 });
  const dragPosition = useRef(new Animated.ValueXY({
    x: layer.x * frame.width / 100,
    y: layer.y * frame.height / 100,
  })).current;
  const dragging = useRef(false);
  const propsRef = useRef({ frame, layer, onMove, onPauseChange, onSelect, paused, size });
  propsRef.current = { frame, layer, onMove, onPauseChange, onSelect, paused, size };
  useEffect(() => {
    if (!dragging.current) {
      dragPosition.setValue({ x: layer.x * frame.width / 100, y: layer.y * frame.height / 100 });
    }
  }, [dragPosition, frame.height, frame.width, layer.x, layer.y]);
  const startPosition = useRef({ x: layer.x, y: layer.y });
  const nextPosition = useRef({ x: layer.x, y: layer.y });
  const wasPlaying = useRef(false);
  const finishDrag = () => {
    const current = propsRef.current;
    dragging.current = false;
    current.onMove(current.layer.id, nextPosition.current.x, nextPosition.current.y);
    current.onSelect(current.layer.id);
    if (wasPlaying.current) current.onPauseChange(false);
  };
  const finishDragRef = useRef(finishDrag);
  finishDragRef.current = finishDrag;
  const responder = useMemo(() => PanResponder.create({
    onStartShouldSetPanResponder: () => true,
    onMoveShouldSetPanResponder: () => true,
    onPanResponderGrant: () => {
      const current = propsRef.current;
      dragging.current = true;
      startPosition.current = { x: current.layer.x, y: current.layer.y };
      nextPosition.current = startPosition.current;
      wasPlaying.current = !current.paused;
      current.onPauseChange(true);
    },
    onPanResponderMove: (_, gesture) => {
      const { frame: currentFrame, size: textSize } = propsRef.current;
      const horizontalInset = Math.min(50, ((textSize.width / 2 + 13) / currentFrame.width) * 100);
      const verticalInset = Math.min(50, ((textSize.height / 2 + 13) / currentFrame.height) * 100);
      const next = {
        x: clamp(startPosition.current.x + gesture.dx / currentFrame.width * 100, horizontalInset, 100 - horizontalInset),
        y: clamp(startPosition.current.y + gesture.dy / currentFrame.height * 100, verticalInset, 100 - verticalInset),
      };
      nextPosition.current = next;
      dragPosition.setValue({
        x: next.x * currentFrame.width / 100,
        y: next.y * currentFrame.height / 100,
      });
    },
    onPanResponderRelease: () => finishDragRef.current(),
    onPanResponderTerminate: () => finishDragRef.current(),
    onPanResponderTerminationRequest: () => false,
  }), [dragPosition]);

  return (
    <Animated.View
      onLayout={event => {
        const { width, height } = event.nativeEvent.layout;
        setSize(current => current.width === width && current.height === height ? current : { width, height });
      }}
      style={[styles.draggableText, {
        left: 0,
        maxWidth: Math.max(1, frame.width * 0.8),
        top: 0,
        transform: [
          { translateX: -size.width / 2 },
          { translateY: -size.height / 2 },
          ...dragPosition.getTranslateTransform(),
        ],
      }]}>
      <View
        {...responder.panHandlers}
        accessibilityLabel={`Tap or drag text: ${layer.text}`}
        style={selected ? styles.selectedTextFrame : undefined}>
        <Text style={[styles.textOverlay, videoOverlayFontStyle(layer.font), videoOverlayBackgroundStyle(layer.background || 'none')]}>{layer.text}</Text>
      </View>
      {selected ? (
        <Pressable
          accessibilityLabel={`Remove text: ${layer.text}`}
          accessibilityRole="button"
          hitSlop={8}
          onPress={() => onRemove(layer.id)}
          style={styles.removeTextButton}>
          <X color="#111111" size={14} strokeWidth={3} />
        </Pressable>
      ) : null}
    </Animated.View>
  );
}

export default function VideoEditor({ initialAspectRatio, onBack, onNext, uri, visible }: Props) {
  const [muted, setMuted] = useState(false);
  const [paused, setPaused] = useState(false);
  const [rate, setRate] = useState(1);
  const [duration, setDuration] = useState(0);
  const [currentTime, setCurrentTime] = useState(0);
  const [trimStart, setTrimStart] = useState(0);
  const [trimEnd, setTrimEnd] = useState(0);
  const [overlayText, setOverlayText] = useState('');
  const [overlayX, setOverlayX] = useState(50);
  const [overlayY, setOverlayY] = useState(50);
  const [overlayFont, setOverlayFont] = useState<VideoOverlayFont>('bold');
  const [overlayBackground, setOverlayBackground] = useState<VideoOverlayBackground>('none');
  const [textLayers, setTextLayers] = useState<EditorTextLayer[]>([]);
  const [selectedTextId, setSelectedTextId] = useState<number | null>(null);
  const nextTextId = useRef(1);
  const [previewAreaSize, setPreviewAreaSize] = useState({ width: 1, height: 1 });
  const [previewSize, setPreviewSize] = useState({ width: 1, height: 1 });
  const [videoAspect, setVideoAspect] = useState(initialAspectRatio && initialAspectRatio > 0 ? initialAspectRatio : 9 / 16);
  const [timelineFrames, setTimelineFrames] = useState<string[]>([]);
  const [textEditorVisible, setTextEditorVisible] = useState(false);
  const [speedPickerVisible, setSpeedPickerVisible] = useState(false);
  const videoRef = useRef<VideoRef>(null);
  const { height: windowHeight, width: windowWidth } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const reduceMotion = useReducedMotion();
  const videoSource = useMemo(() => ({ uri }), [uri]);
  const effectiveTrimEnd = trimEnd || duration;
  const frameAvailableWidth = Math.max(1, previewAreaSize.width - 20);
  const frameAvailableHeight = Math.max(1, previewAreaSize.height - 12);
  const vidsCanvasHeight = Math.max(1, windowHeight - insets.top - insets.bottom - Layout.bottomNavigationHeight - 1);
  const canvasAspect = windowWidth / vidsCanvasHeight;
  const frameWidth = Math.min(frameAvailableWidth, frameAvailableHeight * canvasAspect);
  const frameHeight = Math.min(frameAvailableHeight, frameAvailableWidth / canvasAspect);
  const fillCanvas = videoAspect <= 0.7;
  const videoWidth = fillCanvas ? frameWidth : Math.min(frameWidth, frameHeight * videoAspect);
  const videoHeight = fillCanvas ? frameHeight : Math.min(frameHeight, frameWidth / videoAspect);
  const resumeAfterTimeline = useRef(false);
  const timelineDragging = useRef(false);

  const draftLayer = (): EditorTextLayer => ({
    id: 0, text: overlayText.trim(), x: overlayX, y: overlayY,
    font: overlayFont, background: overlayBackground,
  });
  const collectTextLayers = () => overlayText.trim() ? [...textLayers, draftLayer()] : textLayers;
  const startNewText = () => {
    setOverlayText('');
    setOverlayX(50);
    setOverlayY(50);
    setOverlayFont('bold');
    setOverlayBackground('none');
    setSelectedTextId(null);
    setTextEditorVisible(true);
  };
  const finishText = () => {
    Keyboard.dismiss();
    if (overlayText.trim()) {
      const draft = draftLayer();
      try {
        encodeVideoOverlays([...textLayers, draft]);
      } catch (error) {
        Alert.alert('Video text limit', error instanceof Error ? error.message : 'Shorten your video text.');
        return;
      }
      setTextLayers(current => [...current, { ...draft, id: nextTextId.current++ }]);
    }
    setOverlayText('');
    setSelectedTextId(null);
    setTextEditorVisible(false);
  };
  const moveTextLayer = (id: number, x: number, y: number) => {
    if (id === 0) {
      setOverlayX(x);
      setOverlayY(y);
    } else setTextLayers(current => current.map(layer => layer.id === id ? { ...layer, x, y } : layer));
  };

  useEffect(() => {
    setCurrentTime(0);
    setDuration(0);
    setMuted(false);
    setOverlayText('');
    setOverlayX(50);
    setOverlayY(50);
    setOverlayFont('bold');
    setOverlayBackground('none');
    setTextLayers([]);
    setSelectedTextId(null);
    nextTextId.current = 1;
    setPaused(false);
    setRate(1);
    setSpeedPickerVisible(false);
    setTextEditorVisible(false);
    setTrimEnd(0);
    setTrimStart(0);
    setVideoAspect(initialAspectRatio && initialAspectRatio > 0 ? initialAspectRatio : 9 / 16);
    setTimelineFrames([]);
  }, [initialAspectRatio, uri]);

  useEffect(() => {
    if (!visible || !duration || !uri) return;
    let active = true;
    setTimelineFrames([]);
    loadVideoTimelineFrames(uri, duration, (index, frameUri) => {
      if (!active) return;
      setTimelineFrames(current => {
        if (current[index] === frameUri) return current;
        const next = [...current];
        next[index] = frameUri;
        return next;
      });
    }).catch(() => undefined);
    return () => { active = false; };
  }, [duration, uri, visible]);

  const updateTimeline = (kind: 'end' | 'playhead' | 'start', value: number) => {
    if (!duration) return;
    if (kind === 'start') {
      const next = clamp(value, 0, Math.max(0, effectiveTrimEnd - MIN_CLIP_SECONDS));
      setTrimStart(next);
      setCurrentTime(next);
      videoRef.current?.seek(next);
    } else if (kind === 'end') {
      const next = clamp(value, trimStart + MIN_CLIP_SECONDS, duration);
      setTrimEnd(next);
      const seekTo = clamp(currentTime, trimStart, next);
      setCurrentTime(seekTo);
      videoRef.current?.seek(seekTo);
    } else {
      const next = clamp(value, trimStart, effectiveTrimEnd);
      setCurrentTime(next);
      videoRef.current?.seek(next);
    }
  };

  const resetEdits = () => {
    setMuted(false);
    setOverlayText('');
    setOverlayX(50);
    setOverlayY(50);
    setOverlayFont('bold');
    setOverlayBackground('none');
    setTextLayers([]);
    setSelectedTextId(null);
    setRate(1);
    setTrimStart(0);
    setTrimEnd(duration);
    setCurrentTime(0);
    videoRef.current?.seek(0);
  };

  return (
    <Modal animationType={reduceMotion ? 'none' : 'slide'} onRequestClose={onBack} visible={visible}>
      <SafeAreaView accessibilityViewIsModal style={styles.container}>
        <RoundupStatusBar backgroundColor={palette.background} barStyle="light-content" translucent={false} />
        <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={styles.content}>
          <View style={styles.header}>
            <MotionPressable accessibilityLabel="Close video editor" accessibilityRole="button" hitSlop={12} onPress={onBack}>
              <X color={palette.onSurface} size={25} />
            </MotionPressable>
            <Text style={styles.title}>Edit video</Text>
            <MotionPressable
              accessibilityLabel="Continue to post preview"
              accessibilityRole="button"
              disabled={!duration}
              onPress={() => {
                try {
                  const encodedText = encodeVideoOverlays(collectTextLayers());
                  onNext({
                    duration,
                    muted,
                    overlayText: encodedText,
                    rate,
                    trimEnd: effectiveTrimEnd,
                    trimStart,
                  });
                } catch (error) {
                  Alert.alert('Video text limit', error instanceof Error ? error.message : 'Shorten your video text.');
                }
              }}>
              <Text style={[styles.next, !duration && styles.nextDisabled]}>Next</Text>
            </MotionPressable>
          </View>

          <View
            onLayout={event => {
              const { width, height } = event.nativeEvent.layout;
              setPreviewAreaSize(current => current.width === width && current.height === height ? current : { width, height });
            }}
            style={styles.previewStage}>
            <View
              onLayout={event => {
                const { width, height } = event.nativeEvent.layout;
                setPreviewSize(current => current.width === width && current.height === height ? current : { width, height });
              }}
              style={[styles.previewFrame, { height: frameHeight, width: frameWidth }]}>
            <Video
              muted={muted}
              paused={paused || !visible}
              progressUpdateInterval={500}
              rate={rate}
              repeat={false}
              resizeMode={fillCanvas ? 'stretch' : 'contain'}
              source={videoSource}
              style={[styles.video, {
                height: videoHeight,
                left: (frameWidth - videoWidth) / 2,
                top: (frameHeight - videoHeight) / 2,
                width: videoWidth,
              }]}
              ref={videoRef}
              onEnd={() => {
                setCurrentTime(trimStart);
                videoRef.current?.seek(trimStart);
              }}
              onLoad={event => {
                if (event.duration > 30.05) {
                  Alert.alert('Video is too long', 'Only videos under 30 seconds are allowed.', [{ text: 'Choose another', onPress: onBack }]);
                  return;
                }
                const naturalWidth = Number(event.naturalSize?.width);
                const naturalHeight = Number(event.naturalSize?.height);
                if (naturalWidth > 0 && naturalHeight > 0) {
                  const rawAspect = naturalWidth / naturalHeight;
                  const orientation = event.naturalSize?.orientation;
                  setVideoAspect(orientation === 'portrait' && rawAspect > 1
                    ? 1 / rawAspect
                    : orientation === 'landscape' && rawAspect < 1 ? 1 / rawAspect : rawAspect);
                }
                setDuration(event.duration);
                setTrimEnd(event.duration);
              }}
              onProgress={event => {
                if (timelineDragging.current) return;
                if (effectiveTrimEnd > trimStart && event.currentTime >= effectiveTrimEnd) {
                  setCurrentTime(trimStart);
                  videoRef.current?.seek(trimStart);
                } else setCurrentTime(event.currentTime);
              }}
            />
            <MotionPressable
              accessibilityLabel={paused ? 'Play video' : 'Pause video'}
              accessibilityRole="button"
              pressedOpacity={1}
              pressedScale={1}
              onPress={() => setPaused(current => !current)}
              style={styles.previewTap}>
              {paused ? <View style={styles.playButton}><Play fill={palette.onSurface} color={palette.onSurface} size={24} /></View> : null}
            </MotionPressable>
            {textLayers.map(layer => (
              <DraggableVideoText
                key={layer.id}
                frame={previewSize}
                layer={layer}
                onMove={moveTextLayer}
                onPauseChange={setPaused}
                onRemove={id => {
                  setTextLayers(current => current.filter(item => item.id !== id));
                  setSelectedTextId(null);
                }}
                onSelect={setSelectedTextId}
                paused={paused}
                selected={selectedTextId === layer.id}
              />
            ))}
            {overlayText.trim() ? (
              <DraggableVideoText
                key="draft"
                frame={previewSize}
                layer={draftLayer()}
                onMove={moveTextLayer}
                onPauseChange={setPaused}
                onRemove={() => setOverlayText('')}
                onSelect={() => setSelectedTextId(null)}
                paused={paused}
                selected
              />
            ) : null}
            </View>
          </View>

          <View style={styles.editorPanel}>
            {!textEditorVisible ? <>
              <View style={styles.timeRow}>
                <Text style={styles.timeText}>{formatTime(currentTime)}</Text>
                <Text style={styles.clipTime}>{formatTime(trimStart)} – {formatTime(effectiveTrimEnd)}</Text>
                <Text style={styles.timeText}>{formatTime(duration)}</Text>
              </View>
              <EditTimeline
                currentTime={currentTime}
                duration={duration}
                frames={timelineFrames}
                onChange={updateTimeline}
                onInteractionEnd={() => {
                  timelineDragging.current = false;
                  if (resumeAfterTimeline.current) setPaused(false);
                }}
                onInteractionStart={() => {
                  timelineDragging.current = true;
                  resumeAfterTimeline.current = !paused;
                  setPaused(true);
                }}
                trimEnd={effectiveTrimEnd}
                trimStart={trimStart}
              />
            </> : null}

            {textEditorVisible ? (
              <View style={styles.textInputRow}>
                <TextInput
                  accessibilityLabel="Text on video"
                  autoFocus
                  maxLength={VIDEO_OVERLAY_TEXT_LIMIT}
                  onChangeText={setOverlayText}
                  onSubmitEditing={finishText}
                  placeholder="Add text to your video"
                  placeholderTextColor={palette.onSurfaceVariant}
                  returnKeyType="done"
                  style={styles.textInput}
                  value={overlayText}
                />
                <Text style={styles.textCount}>{overlayText.length}/{VIDEO_OVERLAY_TEXT_LIMIT}</Text>
                <MotionPressable
                  accessibilityLabel="Finish editing video text"
                  accessibilityRole="button"
                  onPress={finishText}
                  style={styles.textDoneButton}>
                  <Text style={styles.textDoneLabel}>Done</Text>
                </MotionPressable>
              </View>
            ) : null}

            {textEditorVisible ? (
              <View style={styles.fontRow}>
                {VIDEO_OVERLAY_FONTS.map(font => (
                  <MotionPressable
                    key={font}
                    accessibilityLabel={`${font} video text font`}
                    accessibilityRole="button"
                    accessibilityState={{ selected: overlayFont === font }}
                    onPress={() => { setOverlayFont(font); Keyboard.dismiss(); }}
                    style={[styles.fontButton, overlayFont === font && styles.activeFontButton]}>
                    <Text style={[styles.fontSample, videoOverlayFontStyle(font)]}>Aa</Text>
                    <Text style={styles.fontName}>{font}</Text>
                  </MotionPressable>
                ))}
              </View>
            ) : null}

            {textEditorVisible ? (
              <View style={styles.backgroundRow}>
                <Text style={styles.backgroundLabel}>Text padding</Text>
                {VIDEO_OVERLAY_BACKGROUNDS.map(background => (
                  <MotionPressable
                    key={background}
                    accessibilityLabel={`${background} text background`}
                    accessibilityRole="button"
                    accessibilityState={{ selected: overlayBackground === background }}
                    onPress={() => { setOverlayBackground(background); Keyboard.dismiss(); }}
                    style={[
                      styles.backgroundButton,
                      background === 'none' && styles.noBackgroundButton,
                      background === 'white' && styles.whiteBackgroundButton,
                      overlayBackground === background && styles.activeBackgroundButton,
                    ]}>
                    <Text style={[styles.backgroundButtonText, background === 'white' && styles.whiteBackgroundButtonText]}>
                      {background === 'none' ? 'None' : background === 'black' ? 'Black' : 'White'}
                    </Text>
                  </MotionPressable>
                ))}
              </View>
            ) : null}

            {speedPickerVisible ? (
              <View style={styles.speedRow}>
                {[0.5, 1, 1.5, 2].map(value => (
                  <MotionPressable
                    key={value}
                    accessibilityLabel={`Play at ${value} times speed`}
                    accessibilityRole="button"
                    accessibilityState={{ selected: rate === value }}
                    onPress={() => setRate(value)}
                    style={[styles.speedButton, rate === value && styles.activeSpeedButton]}>
                    <Text style={[styles.speedText, rate === value && styles.activeSpeedText]}>{value}x</Text>
                  </MotionPressable>
                ))}
              </View>
            ) : null}

            <View style={styles.toolbar}>
              <MotionPressable accessibilityLabel={muted ? 'Turn sound on' : 'Mute video'} accessibilityRole="button" onPress={() => setMuted(current => !current)} style={styles.tool}>
                {muted ? <VolumeX color={palette.onSurface} size={21} /> : <Volume2 color={palette.onSurface} size={21} />}
                <Text style={styles.toolText}>{muted ? 'Muted' : 'Sound'}</Text>
              </MotionPressable>
              <MotionPressable accessibilityLabel="Add text to video" accessibilityRole="button" accessibilityState={{ selected: textEditorVisible }} onPress={textEditorVisible ? finishText : startNewText} style={[styles.tool, textEditorVisible && styles.activeTool]}>
                <Type color={palette.onSurface} size={21} />
                <Text style={styles.toolText}>Text</Text>
              </MotionPressable>
              <MotionPressable accessibilityLabel="Change video speed" accessibilityRole="button" accessibilityState={{ selected: speedPickerVisible }} onPress={() => setSpeedPickerVisible(current => !current)} style={[styles.tool, speedPickerVisible && styles.activeTool]}>
                <Gauge color={palette.onSurface} size={21} />
                <Text style={styles.toolText}>{rate}x</Text>
              </MotionPressable>
              <MotionPressable accessibilityLabel="Reset video edits" accessibilityRole="button" onPress={resetEdits} style={styles.tool}>
                <RotateCcw color={palette.onSurface} size={20} />
                <Text style={styles.toolText}>Reset</Text>
              </MotionPressable>
            </View>
          </View>
        </KeyboardAvoidingView>
      </SafeAreaView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  container: { backgroundColor: palette.background, flex: 1 }, content: { flex: 1, minHeight: 0 },
  header: { alignItems: 'center', flexDirection: 'row', justifyContent: 'space-between', paddingHorizontal: 18, paddingVertical: 13 },
  title: { color: palette.onSurface, fontSize: 17, fontWeight: '800' }, next: { color: palette.primary, fontSize: 16, fontWeight: '800' }, nextDisabled: { opacity: 0.45 },
  previewStage: { alignItems: 'center', backgroundColor: palette.background, flex: 1, justifyContent: 'center', minHeight: 0, overflow: 'hidden' },
  previewFrame: { backgroundColor: '#000000', overflow: 'hidden', position: 'relative' },
  video: { position: 'absolute' },
  previewTap: { alignItems: 'center', bottom: 0, justifyContent: 'center', left: 0, position: 'absolute', right: 0, top: 0 },
  playButton: { alignItems: 'center', backgroundColor: 'rgba(0,0,0,0.58)', borderRadius: 28, height: 56, justifyContent: 'center', width: 56 },
  draggableText: { position: 'absolute', zIndex: 4 },
  selectedTextFrame: { borderColor: '#FFFFFF', borderRadius: 5, borderWidth: 1.5, padding: 3 },
  removeTextButton: { alignItems: 'center', backgroundColor: '#FFFFFF', borderRadius: 13, height: 25, justifyContent: 'center', position: 'absolute', right: -12, top: -12, width: 25, zIndex: 5 },
  textOverlay: { color: palette.onSurface, textAlign: 'center', textShadowColor: 'rgba(0,0,0,0.92)', textShadowOffset: { width: 0, height: 2 }, textShadowRadius: 5 },
  editorPanel: { backgroundColor: palette.elevation.level1, borderTopLeftRadius: 24, borderTopRightRadius: 24, flexShrink: 0, paddingHorizontal: 16, paddingTop: 12 },
  timeRow: { alignItems: 'center', flexDirection: 'row', justifyContent: 'space-between' },
  timeText: { color: palette.onSurfaceVariant, fontSize: 11, fontVariant: ['tabular-nums'] }, clipTime: { color: palette.onSurface, fontSize: 11, fontVariant: ['tabular-nums'], fontWeight: '700' },
  timelineGroup: { width: '100%' },
  progressTouch: { height: 28, justifyContent: 'center' },
  progressRail: { backgroundColor: palette.surfaceVariant, borderRadius: 3, height: 4, position: 'relative', width: '100%' },
  progressFill: { backgroundColor: palette.primary, borderRadius: 3, height: 4 },
  progressThumb: { backgroundColor: palette.primary, borderColor: palette.onSurface, borderRadius: 7, borderWidth: 2, height: 14, position: 'absolute', top: -5, width: 14 },
  trimHeading: { alignItems: 'center', flexDirection: 'row', justifyContent: 'space-between', marginTop: 4 },
  trimLabel: { color: palette.onSurface, fontSize: 12, fontWeight: '800' },
  trimLength: { color: palette.onSurfaceVariant, fontSize: 11, fontVariant: ['tabular-nums'] },
  trimTouch: { height: 44, justifyContent: 'center', width: '100%' },
  trimRail: { backgroundColor: palette.surfaceVariant, borderRadius: 9, height: 34, overflow: 'visible', position: 'relative', width: '100%' },
  trimFrames: { borderRadius: 8, flexDirection: 'row', height: 34, overflow: 'hidden', width: '100%' },
  trimFrame: { flex: 1, height: 34 },
  trimFramePlaceholder: { backgroundColor: palette.surfaceVariant },
  trimOutside: { backgroundColor: 'rgba(0,0,0,0.58)', height: 34, position: 'absolute', top: 0 },
  trimSelected: { borderColor: palette.primary, borderRadius: 8, borderWidth: 2, height: 34, position: 'absolute', top: 0 },
  trimHandle: { backgroundColor: palette.primary, borderRadius: 4, height: 42, position: 'absolute', top: -4, width: 10 },
  trimPlayhead: { backgroundColor: palette.onSurface, height: 40, position: 'absolute', top: -3, width: 2 },
  textInputRow: { alignItems: 'center', backgroundColor: palette.elevation.level2, borderRadius: 16, flexDirection: 'row', marginBottom: 8, paddingHorizontal: 12 },
  textInput: { color: palette.onSurface, flex: 1, fontSize: 15, height: 44, paddingVertical: 0 }, textCount: { color: palette.onSurfaceVariant, fontSize: 11, marginLeft: 8 },
  textDoneButton: { marginLeft: 12, paddingVertical: 8 },
  textDoneLabel: { color: palette.onSurface, fontSize: 12, fontWeight: '800' },
  fontRow: { flexDirection: 'row', gap: 6, justifyContent: 'space-between', marginBottom: 8 },
  fontButton: { alignItems: 'center', borderRadius: 13, flex: 1, paddingVertical: 5 },
  activeFontButton: { backgroundColor: palette.secondaryContainer },
  fontSample: { color: palette.onSurface, textAlign: 'center' },
  fontName: { color: palette.onSurfaceVariant, fontSize: 10, marginTop: 1, textTransform: 'capitalize' },
  backgroundRow: { alignItems: 'center', flexDirection: 'row', gap: 7, marginBottom: 8 },
  backgroundLabel: { color: palette.onSurfaceVariant, fontSize: 11, marginRight: 2 },
  backgroundButton: { alignItems: 'center', backgroundColor: '#141414', borderColor: palette.outlineVariant, borderRadius: 10, borderWidth: 1, flex: 1, paddingVertical: 7 },
  noBackgroundButton: { backgroundColor: 'transparent' },
  whiteBackgroundButton: { backgroundColor: '#FFFFFF' },
  activeBackgroundButton: { borderColor: palette.onSurface, borderWidth: 2, paddingVertical: 6 },
  backgroundButtonText: { color: '#FFFFFF', fontSize: 11, fontWeight: '700' },
  whiteBackgroundButtonText: { color: '#111111' },
  speedRow: { flexDirection: 'row', gap: 9, justifyContent: 'center', marginBottom: 8 }, speedButton: { alignItems: 'center', borderColor: palette.outlineVariant, borderRadius: 20, borderWidth: 1, minWidth: 52, paddingHorizontal: 10, paddingVertical: 8 },
  activeSpeedButton: { backgroundColor: palette.secondaryContainer, borderColor: palette.secondaryContainer }, speedText: { color: palette.onSurface, fontSize: 13, fontWeight: '700' }, activeSpeedText: { color: palette.onSecondaryContainer },
  toolbar: { flexDirection: 'row', justifyContent: 'space-around', paddingBottom: 8, paddingTop: 4 }, tool: { alignItems: 'center', borderRadius: 20, minWidth: 62, paddingHorizontal: 7, paddingVertical: 8 },
  activeTool: { backgroundColor: palette.secondaryContainer }, toolText: { color: palette.onSurface, fontSize: 11, fontWeight: '700', marginTop: 4 },
});
