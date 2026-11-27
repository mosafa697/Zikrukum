import React, { useState, useEffect, useCallback, useRef } from 'react';
import { BackHandler, StyleSheet, View, Text } from 'react-native';
import * as KeepAwake from 'expo-keep-awake';
import { useDispatch, useSelector } from 'react-redux';
import {
  useRoute,
  useNavigation,
  UNSTABLE_usePreventRemove,
  type NavigationAction,
  type RouteProp,
} from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import type { RootStackParamList } from '../navigation/RootNavigator';
import { azkar } from '../mappers/azkarMapper';
import { setPhases, shufflePhases, resetPhases } from '../store/slices/phasesSlice';
import {
  setPhasesLengthCount,
  setIndexCount,
  resetIndexCount,
  setIsLastPhrase,
  incrementIndex,
} from '../store/slices/indexCountSlice';
import { incrementTotalCount } from '../store/slices/totalCountSlice';
import { completeCategory } from '../store/slices/milestonesSlice';
import { RootState } from '../store';
import { PhraseCard } from '../components/PhraseCard';
import { CategoryDialog } from '../components/CategoryDialog';
import { AZKAR_PRIMARY_FONT, getAzkarTheme } from '../theme/azkarTheme';
import { getStoredValue, setStoredValue, removeStoredValue } from '../utils/storage';
import { t } from '../i18n';
import { formatNumber } from '../utils/numberFormatting';
import useTimeGuardedCallback from '../utils/useTimeGuardedCallback';
import { useZikrAudio } from '../audio/useZikrAudio';
import { triggerCountHaptic } from '../utils/haptics';
import { config } from '../config/config';
import { useVolumeNav } from '../utils/useVolumeNav';

export function CategoryScreen() {
  const dispatch = useDispatch();
  const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const route = useRoute<RouteProp<RootStackParamList, 'Category'>>();
  const categoryId = route.params?.categoryId ?? '1';
  const categoryData = azkar.find((item) => item.id.toString() === categoryId);

  const index = useSelector((state: RootState) => state.indexCount.value);
  const categoryPhrases = useSelector((state: RootState) => state.phases.value);
  const shuffle = useSelector((state: RootState) => state.phases.shuffle);
  const wasShuffled = useSelector((state: RootState) => state.phases.wasShuffled);
  const themeName = useSelector((state: RootState) => state.theme.value);
  const theme = getAzkarTheme(themeName);
  const autoPlayNext = useSelector((state: RootState) => state.audio.autoPlayNext);
  const audioEnabled = useSelector((state: RootState) => state.audio.audioEnabled);
  const isLastPhrase = useSelector((state: RootState) => state.indexCount.isLastPhrase);
  const volumeNavEnabled = useSelector((state: RootState) => state.volumeNav.enabled);
  const hapticsEnabled = useSelector((state: RootState) => state.haptics.enabled);
  const shouldAutoPlayRef = useRef(false);

  const [isAnimating, setIsAnimating] = useState(false);
  const [clicks, setClicks] = useState<number[]>([]);
  // #37 completion notice + #38 exit confirmation dialog state.
  const [completionVisible, setCompletionVisible] = useState(false);
  const [exitVisible, setExitVisible] = useState(false);
  const [allowRouteRemoval, setAllowRouteRemoval] = useState(false);
  // Exactly-once guard for the completion notice, per category visit.
  const completionShownRef = useRef(false);
  // Lets an approved route removal proceed after progress cleanup.
  const allowLeaveRef = useRef(false);
  const exitInProgressRef = useRef(false);
  // Which back path is awaiting confirmation: header button or system back.
  const pendingSourceRef = useRef<'header' | 'back' | null>(null);
  const pendingActionRef = useRef<NavigationAction | null>(null);
  const pendingNavigationRef = useRef<(() => void) | null>(null);
  const visitTimersRef = useRef(new Set<ReturnType<typeof setTimeout>>());
  const previousCategoryIdRef = useRef(categoryId);
  const indexHydratedRef = useRef(false);

  const scheduleVisitTimeout = useCallback((callback: () => void) => {
    let timer: ReturnType<typeof setTimeout>;
    timer = setTimeout(() => {
      visitTimersRef.current.delete(timer);
      if (!exitInProgressRef.current) callback();
    }, 300);
    visitTimersRef.current.add(timer);
  }, []);

  // Progress derivation from clicks (not index): swipes and audio auto-advance
  // move the index without counting, so only counted taps measure progress.
  const completedItems = categoryPhrases.filter((phrase, i) => (clicks[i] ?? 0) >= phrase.count).length;
  const totalTaps = clicks.reduce((sum, n) => sum + (n ?? 0), 0);
  const allComplete =
    categoryPhrases.length > 0 &&
    clicks.length === categoryPhrases.length &&
    completedItems === categoryPhrases.length;
  const allCompleteRef = useRef(allComplete);
  allCompleteRef.current = allComplete;
  // Mirrored for the mount-once back and route-removal handlers.
  const totalTapsRef = useRef(totalTaps);
  totalTapsRef.current = totalTaps;

  const currentPhrase = categoryPhrases[index];
  const remainingCount = Math.max(0, (currentPhrase?.count ?? 1) - (clicks[index] ?? 0));

  // Refs so the volume-button listener (registered once with empty deps) always
  // reads the latest index and phrase count without stale-closure issues.
  const indexRef = useRef(index);
  const maxIndexRef = useRef(categoryPhrases.length - 1);
  indexRef.current = index;
  maxIndexRef.current = categoryPhrases.length - 1;
  const phraseClicksRef = useRef(clicks[index] ?? 0);
  const phraseCountRef = useRef(currentPhrase?.count ?? 1);
  phraseClicksRef.current = clicks[index] ?? 0;
  phraseCountRef.current = currentPhrase?.count ?? 1;
  // Latest haptics flag for the volume listener and audio-loop callback,
  // which cannot read fresh Redux state without re-registering.
  const hapticsRef = useRef(hapticsEnabled);
  hapticsRef.current = hapticsEnabled;
  // Passes presses through to the OS while audio plays (#10).
  // Playback intent survives Redux-status gaps (status events not delivered
  // on a device): set on play press, cleared on pause/finish/error.
  const playIntentRef = useRef(false);

  const handleAudioLoop = useCallback(() => {
    if (exitInProgressRef.current) return;
    const idx = indexRef.current;
    const phraseCount = phraseCountRef.current;
    const currentCount = phraseClicksRef.current;
    if (currentCount >= phraseCount) return;
    const newCount = currentCount + 1;
    setClicks((prev) => {
      const next = [...prev];
      next[idx] = newCount;
      return next;
    });
    dispatch(incrementTotalCount());
    if (hapticsRef.current) triggerCountHaptic();
    setIsAnimating(true);
    if (newCount >= phraseCount) {
      scheduleVisitTimeout(() => dispatch(incrementIndex()));
    }
    // Natural count-through of the final phrase completes the category.
    // Resets navigate without counting, so they never reach this branch.
    if (newCount >= phraseCount && idx === maxIndexRef.current) {
      dispatch(completeCategory(categoryId));
    }
    scheduleVisitTimeout(() => setIsAnimating(false));
  }, [dispatch, categoryId, scheduleVisitTimeout]);

  const handleAudioEnded = useCallback(() => {
    if (!audioEnabled || !autoPlayNext) return;
    if (isLastPhrase) return;
    shouldAutoPlayRef.current = true;
  }, [audioEnabled, autoPlayNext, isLastPhrase]);

  const {
    status: audioStatus,
    audioAvailable,
    toggle: toggleAudio,
    rate: audioRate,
    setRate: setAudioRate,
    seekTo: seekAudioTo,
    repeat: audioRepeat,
    setRepeat: setAudioRepeat,
  } = useZikrAudio({
    phrase: currentPhrase,
    category: categoryData,
    repeatCount: remainingCount > 0 ? remainingCount : 1,
    onLoop: handleAudioLoop,
    onEnded: handleAudioEnded,
  });

  useEffect(() => {
    if (!shouldAutoPlayRef.current || !audioEnabled || !currentPhrase) return;
    shouldAutoPlayRef.current = false;
    playIntentRef.current = true;
    void toggleAudio();
  }, [audioEnabled, currentPhrase, toggleAudio]);

  const isAudioPlaying = audioStatus === 'playing';
  const audioStatusRef = useRef(audioStatus);
  audioStatusRef.current = audioStatus;
  // Intent covers the windows Redux status misses (loading before the first
  // event, or events lost on device): after a play press, keys mean volume
  // until pause, finish, error, or missing audio.
  const audioActive = isAudioPlaying || playIntentRef.current;

  const handleToggleAudio = useCallback(() => {
    playIntentRef.current = audioStatus !== 'playing';
    void toggleAudio();
  }, [audioStatus, toggleAudio]);

  // Speed cycles are guarded against double taps; seeks are gesture-committed
  // (one commit per release) so they pass straight through.
  const handleRateChange = useTimeGuardedCallback(
    (rate: number) => setAudioRate(rate),
    config.interaction.navButtonGuardMs
  );

  const handleSeekAudio = useCallback(
    (seconds: number) => {
      void seekAudioTo(seconds);
    },
    [seekAudioTo]
  );

  useEffect(() => {
    if (
      audioStatus === 'paused' ||
      audioStatus === 'finished' ||
      audioStatus === 'error' ||
      audioStatus === 'missing'
    ) {
      playIntentRef.current = false;
    }
  }, [audioStatus]);

  // Keep the screen awake while the user is reading zikr on this screen.
  useEffect(() => {
    let active = true;
    void KeepAwake.activateKeepAwakeAsync().then(() => {
      if (!active) {
        void KeepAwake.deactivateKeepAwake();
      }
    });
    return () => {
      active = false;
      void KeepAwake.deactivateKeepAwake();
    };
  }, []);

  // Load phrases and reset per-phrase click counters when category changes
  useEffect(() => {
    const previousCategoryId = previousCategoryIdRef.current;
    if (previousCategoryId !== categoryId) {
      previousCategoryIdRef.current = categoryId;
      void removeStoredValue(`azkar-index-${previousCategoryId}`);
      visitTimersRef.current.forEach(clearTimeout);
      visitTimersRef.current.clear();
      dispatch(resetPhases());
      dispatch(resetIndexCount());
      setIsAnimating(false);
    }

    if (categoryData?.phrases?.length) {
      dispatch(setPhases(categoryData.phrases));
      dispatch(setPhasesLengthCount(categoryData.phrases.length - 1));
      setClicks(new Array(categoryData.phrases.length).fill(0));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [categoryId]);

  // Restore the saved phrase index from storage (async)
  useEffect(() => {
    let active = true;
    indexHydratedRef.current = false;
    void (async () => {
      const saved = await getStoredValue<number>(`azkar-index-${categoryId}`, 0);
      if (!active) return;
      indexHydratedRef.current = true;
      dispatch(setIndexCount(saved));
    })();
    return () => {
      active = false;
    };
  }, [categoryId, dispatch]);

  // Persist current phrase index
  useEffect(() => {
    if (indexHydratedRef.current && categoryPhrases.length > 0) {
      setStoredValue(`azkar-index-${categoryId}`, index);
    }
  }, [index, categoryId, categoryPhrases.length]);

  // Fresh dialog state per category visit.
  useEffect(() => {
    completionShownRef.current = false;
    allowLeaveRef.current = false;
    exitInProgressRef.current = false;
    setAllowRouteRemoval(false);
    pendingSourceRef.current = null;
    pendingActionRef.current = null;
    pendingNavigationRef.current = null;
    setCompletionVisible(false);
    setExitVisible(false);
  }, [categoryId]);

  // #37: show the completion notice exactly once, when every phrase has been
  // counted through. clicks[] starts at zero and only grows via natural
  // count-through (tap / audio loop / volume-down), so restores, swipes and
  // resets can never satisfy this — only real completion fires it.
  useEffect(() => {
    if (allComplete && !completionShownRef.current) {
      completionShownRef.current = true;
      setCompletionVisible(true);
    }
  }, [allComplete]);

  // Shuffle on first load if enabled
  useEffect(() => {
    if (shuffle && !wasShuffled && categoryPhrases.length > 0) {
      dispatch(shufflePhases());
    }
  }, [shuffle, wasShuffled, categoryPhrases.length, dispatch]);

  // Keep isLastPhrase in sync
  useEffect(() => {
    dispatch(setIsLastPhrase(categoryPhrases.length > 0 && index === categoryPhrases.length - 1));
  }, [index, categoryPhrases.length, dispatch]);

  // Resize clicks array if phrase count changes (e.g. after shuffle)
  useEffect(() => {
    if (categoryPhrases.length > 0) {
      setClicks((prev) =>
        prev.length === categoryPhrases.length ? prev : new Array(categoryPhrases.length).fill(0)
      );
    }
  }, [categoryPhrases.length]);

  // Hardware volume buttons navigate between zikr phrases (single physical
  // press = one action; long-press auto-repeat collapses to one via the shared
  // hook cooldown + always-snap-back, so the baseline never drifts to a rail).
  // Exception (#10): while audio is active, presses control system volume.
  const handleVolumeUp = useCallback(() => {
    if (exitInProgressRef.current) return;
    // Volume up -> go back to the previous zikr without touching the counter.
    if (indexRef.current > 0) {
      dispatch(setIndexCount(indexRef.current - 1));
    }
  }, [dispatch]);

  const handleVolumeDown = useCallback(() => {
    if (exitInProgressRef.current) return;
    // Volume down -> decrement the current zikr's counter first; once it
    // reaches the phrase's required count, switch to the next zikr.
    const maxIndex = maxIndexRef.current;
    const idx = indexRef.current;
    const phraseCount = phraseCountRef.current;
    const currentCount = phraseClicksRef.current;
    if (currentCount < phraseCount) {
      const newCount = currentCount + 1;
      setClicks((prev) => {
        const next = [...prev];
        next[idx] = newCount;
        return next;
      });
      dispatch(incrementTotalCount());
      if (hapticsRef.current) triggerCountHaptic();
      setIsAnimating(true);
      if (newCount >= phraseCount) {
        scheduleVisitTimeout(() => dispatch(incrementIndex()));
      }
      // Natural count-through of the final phrase completes the category.
      if (newCount >= phraseCount && idx === maxIndex) {
        dispatch(completeCategory(categoryId));
      }
      scheduleVisitTimeout(() => setIsAnimating(false));
    } else if (idx < maxIndex) {
      dispatch(incrementIndex());
    }
  }, [dispatch, categoryId, scheduleVisitTimeout]);

  useVolumeNav({
    enabled: volumeNavEnabled,
    audioActive,
    onVolumeUp: handleVolumeUp,
    onVolumeDown: handleVolumeDown,
  });

  const handlePhraseClick = useCallback(() => {
    if (exitInProgressRef.current) return;
    const phraseCount = categoryPhrases[index]?.count ?? 0;
    const currentCount = clicks[index] ?? 0;
    if (currentCount >= phraseCount) return;

    const newCount = currentCount + 1;
    setClicks((prev) => {
      const next = [...prev];
      next[index] = newCount;
      return next;
    });
    dispatch(incrementTotalCount());
    if (hapticsEnabled) triggerCountHaptic();
    setIsAnimating(true);

    if (newCount >= phraseCount) {
      scheduleVisitTimeout(() => dispatch(incrementIndex()));
    }
    // Natural count-through of the final phrase completes the category.
    if (newCount >= phraseCount && index === categoryPhrases.length - 1) {
      dispatch(completeCategory(categoryId));
    }
    scheduleVisitTimeout(() => setIsAnimating(false));
  }, [clicks, index, categoryPhrases, categoryId, dispatch, hapticsEnabled, scheduleVisitTimeout]);

  const leaveCategory = useCallback(
    async (continueNavigation: () => void) => {
      if (exitInProgressRef.current) return;
      exitInProgressRef.current = true;
      visitTimersRef.current.forEach(clearTimeout);
      visitTimersRef.current.clear();

      await removeStoredValue(`azkar-index-${categoryId}`);
      dispatch(resetPhases());
      dispatch(resetIndexCount());
      setClicks([]);
      setIsAnimating(false);
      setExitVisible(false);
      allowLeaveRef.current = true;
      pendingNavigationRef.current = continueNavigation;
      setAllowRouteRemoval(true);
    },
    [categoryId, dispatch]
  );

  // Header-back leave: clear saved index and return to Categories.
  const doLeaveHeader = useCallback(() => {
    pendingActionRef.current = null;
    void leaveCategory(() => navigation.navigate('Categories'));
  }, [leaveCategory, navigation]);

  // #38: header back confirms when progress exists but the category is
  // incomplete (zero taps = nothing to confirm, leave silently).
  const requestHeaderBack = useCallback(() => {
    if (allCompleteRef.current || totalTapsRef.current === 0) {
      void doLeaveHeader();
      return;
    }
    pendingSourceRef.current = 'header';
    setExitVisible(true);
  }, [doLeaveHeader]);

  // PhraseCard calls onBack raw, so guard here against double taps.
  const handleBack = useTimeGuardedCallback(requestHeaderBack, config.interaction.navButtonGuardMs);

  // #38: system back (Android hardware key, iOS gesture, web) confirms the
  // same way; approved exits clear progress before replaying the back action.
  const handleExitContinue = useCallback(() => {
    pendingSourceRef.current = null;
    pendingActionRef.current = null;
    setExitVisible(false);
  }, []);

  const handleExitLeave = useCallback(() => {
    const source = pendingSourceRef.current;
    const pendingAction = pendingActionRef.current;
    pendingSourceRef.current = null;
    pendingActionRef.current = null;
    if (source === 'header') {
      doLeaveHeader();
    } else {
      void leaveCategory(() => {
        if (pendingAction) {
          navigation.dispatch(pendingAction);
        } else if (navigation.canGoBack()) {
          navigation.goBack();
        } else {
          navigation.navigate('Categories');
        }
      });
    }
  }, [doLeaveHeader, leaveCategory, navigation]);

  const handleCompletionDismiss = useCallback(() => {
    // Dismiss then return to Categories — the category is finished, so the
    // saved index is cleared and the store reset (same path as header leave).
    setCompletionVisible(false);
    void doLeaveHeader();
  }, [doLeaveHeader]);

  // Android hardware back key. Consumed while incomplete so the dialog shows
  // instead; complete (or zero taps) falls through to the default behavior.
  useEffect(() => {
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      if (allowLeaveRef.current || allCompleteRef.current || totalTapsRef.current === 0) {
        return false;
      }
      pendingSourceRef.current = 'back';
      pendingActionRef.current = null;
      setExitVisible(true);
      return true;
    });
    return () => subscription.remove();
  }, []);

  // Prevent removal through native-stack's supported interception path, then
  // replay it only after persisted and transient progress has been cleared.
  UNSTABLE_usePreventRemove(!allowRouteRemoval, ({ data }) => {
    if (exitInProgressRef.current) return;

    if (!allCompleteRef.current && totalTapsRef.current > 0) {
      pendingSourceRef.current = 'back';
      pendingActionRef.current = data.action;
      setExitVisible(true);
      return;
    }

    pendingSourceRef.current = null;
    pendingActionRef.current = null;
    void leaveCategory(() => navigation.dispatch(data.action));
  });

  useEffect(() => {
    if (!allowRouteRemoval) return;
    const continueNavigation = pendingNavigationRef.current;
    pendingNavigationRef.current = null;
    continueNavigation?.();
  }, [allowRouteRemoval]);

  useEffect(
    () => () => {
      visitTimersRef.current.forEach(clearTimeout);
      visitTimersRef.current.clear();
    },
    []
  );

  if (!categoryData || !currentPhrase) {
    return (
      <View style={[styles.container, { backgroundColor: theme.bgColor }]}>
        <Text style={[styles.loadingText, { color: theme.textColor }]}>{t('loadingDhikr')}</Text>
      </View>
    );
  }

  return (
    <>
      <PhraseCard
        phrase={currentPhrase}
        counter={clicks[index] ?? 0}
        onPhraseClick={handlePhraseClick}
        isAnimating={isAnimating}
        onBack={handleBack}
        categoryName={categoryData.title}
        audioEnabled={audioEnabled}
        audioAvailable={audioAvailable}
        audioStatus={audioStatus}
        onToggleAudio={handleToggleAudio}
        audioRate={audioRate}
        onRateChange={handleRateChange}
        onSeekAudio={handleSeekAudio}
        audioRepeat={audioRepeat}
        onRepeatChange={setAudioRepeat}
      />
      <CategoryDialog
        visible={completionVisible}
        icon="checkmark-circle-outline"
        title={t('categoryCompleteTitle')}
        body={t('categoryCompleteBody').replace('{count}', formatNumber(categoryPhrases.length))}
        actions={[{ label: t('close'), onPress: handleCompletionDismiss, primary: true }]}
        onRequestClose={handleCompletionDismiss}
        accessibilityLabel={t('categoryCompleteTitle')}
      />
      <CategoryDialog
        visible={exitVisible}
        icon="exit-outline"
        title={t('exitIncompleteTitle')}
        body={t('exitIncompleteBody').replace('{count}', formatNumber(completedItems))}
        actions={[
          { label: t('continueReading'), onPress: handleExitContinue, primary: true },
          { label: t('leaveCategory'), onPress: handleExitLeave },
        ]}
        onRequestClose={handleExitContinue}
        accessibilityLabel={t('exitIncompleteTitle')}
      />
    </>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, justifyContent: 'center', alignItems: 'center' },
  loadingText: { fontSize: 20, textAlign: 'center', fontFamily: AZKAR_PRIMARY_FONT },
});
