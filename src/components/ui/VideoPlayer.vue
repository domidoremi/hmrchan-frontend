<template>
  <div
    ref="playerElement"
    class="vp"
    :class="{
      'is-fullscreen': isFullscreen,
      'is-buffering': dimVideo,
      'is-idle': !showControls && isPlaying,
    }"
    tabindex="0"
    :inert="isSuspended || undefined"
    role="group"
    :aria-label="$t('video.player')"
    @keydown="handleKeydown"
    @mousemove="handleMouseMove"
    @mouseleave="handleMouseLeave"
  >
    <video
      ref="videoRef"
      class="vp__video"
      :style="{ filter: videoFilter }"
      :defaultPlaybackRate="playbackRate"
      :playbackRate="playbackRate"
      :volume="volume"
      :muted="isMuted"
      :src="src"
      :poster="poster"
      :playsinline="playsinline"
      :loop="loopEnabled"
      :preload="preload"
      v-on="mediaEvents"
      @volumechange="onVolumeChange"
      @enterpictureinpicture="isPiP = true"
      @leavepictureinpicture="isPiP = false"
    >
      <track
        v-for="track in normalizedSubtitles"
        :key="`${track.language}-${track.src}`"
        kind="subtitles"
        :label="track.label"
        :srclang="track.language"
        :src="track.src"
        :default="track.language === selectedSubtitleLanguage"
      />
    </video>

    <!-- Gesture indicators -->
    <Transition name="vp-fade">
      <div v-if="showVolumeIndicator" class="vp__indicator">
        <Volume2 :size="28" />
        <span class="vp__indicator-val">{{ indicatorValue }}%</span>
      </div>
    </Transition>
    <Transition name="vp-fade">
      <div v-if="showBrightnessIndicator" class="vp__indicator">
        <Sun :size="28" />
        <span class="vp__indicator-val">{{ indicatorValue }}%</span>
      </div>
    </Transition>
    <Transition name="vp-fade">
      <div v-if="showSeekIndicator" class="vp__indicator">
        <FastForward v-if="seekDirection === 'forward'" :size="28" />
        <Rewind v-else :size="28" />
        <span class="vp__indicator-val">{{ indicatorValue }}s</span>
      </div>
    </Transition>

    <!-- Controls overlay -->
    <div
      v-if="!recovery"
      class="vp__controls"
      :class="{ 'is-visible': showControls || !isPlaying }"
    >
      <div class="vp__gradient vp__gradient--top" />
      <div class="vp__gradient vp__gradient--bottom" />

      <div class="vp__bar">
        <!-- Progress -->
        <div
          ref="progressRef"
          class="vp__progress"
          :class="{ 'is-active': isSeeking || isSeekPending }"
          role="slider"
          tabindex="0"
          :aria-label="$t('video.seek')"
          :aria-valuemin="0"
          :aria-valuemax="Math.max(duration, 0)"
          :aria-valuenow="Math.min(duration, Math.max(currentTime, 0))"
          :aria-disabled="duration <= 0 || undefined"
          :aria-valuetext="`${formatTime(currentTime)} / ${formatTime(duration)}`"
          @click="seekFromPoint($event.clientX)"
          @keydown="handleProgressKeydown"
          @mousedown.left.prevent="startSeekDrag"
          @touchstart.prevent="startSeekDrag"
        >
          <div class="vp__progress-track">
            <div class="vp__progress-buffered" :style="{ width: `${bufferedPercent}%` }" />
            <div class="vp__progress-fill" :style="{ width: `${displayPercent}%` }" />
            <div class="vp__progress-thumb" :style="{ left: `${displayPercent}%` }" />
          </div>
        </div>

        <!-- Button row -->
        <div class="vp__row">
          <div class="vp__group vp__group--left">
            <button
              type="button"
              class="vp__btn"
              :aria-label="isPlaying ? $t('video.pause') : $t('video.play')"
              @click="togglePlay"
            >
              <Pause v-if="isPlaying" :size="20" />
              <Play v-else :size="20" />
            </button>

            <!-- Volume (desktop only) -->
            <div class="vp__volume">
              <button
                type="button"
                class="vp__btn"
                :aria-label="isMuted ? $t('video.unmute') : $t('video.mute')"
                @click="toggleMute"
              >
                <Volume2 v-if="!isMuted && volume > 0.5" :size="20" />
                <Volume1 v-else-if="!isMuted && volume > 0" :size="20" />
                <VolumeX v-else :size="20" />
              </button>
              <div class="vp__volume-track">
                <input
                  type="range"
                  class="vp__slider"
                  min="0"
                  max="100"
                  :value="Math.round(volume * 100)"
                  :aria-label="$t('video.volume')"
                  @input="handleVolumeInput"
                />
              </div>
            </div>

            <div class="vp__time">
              <span class="vp__time-current">{{ formatTime(currentTime) }}</span>
              <span class="vp__time-sep">/</span>
              <span class="vp__time-total">{{ formatTime(duration) }}</span>
            </div>
          </div>

          <div class="vp__group vp__group--right">
            <!-- CC button -->
            <button
              v-if="normalizedSubtitles.length"
              ref="subtitleBtnRef"
              type="button"
              class="vp__btn vp__btn--cc"
              :class="{ 'is-active': !!selectedSubtitleLanguage }"
              :aria-label="
                selectedSubtitleFailed ? $t('video.subtitleLoadFailed') : $t('video.subtitles')
              "
              :title="selectedSubtitleFailed ? $t('video.subtitleLoadFailed') : undefined"
              :aria-pressed="!!selectedSubtitleLanguage"
              aria-haspopup="dialog"
              :aria-expanded="showSubtitlePicker"
              :aria-controls="subtitlePanelId"
              @click="toggleSubtitlePicker"
            >
              CC<span v-if="selectedSubtitleFailed" aria-hidden="true">!</span>
            </button>

            <!-- Settings -->
            <button
              ref="settingsBtnRef"
              type="button"
              class="vp__btn"
              :aria-label="$t('video.settings')"
              aria-haspopup="dialog"
              :aria-expanded="showSettings"
              :aria-controls="settingsPanelId"
              @click="toggleSettingsPanel"
            >
              <Settings :size="20" />
            </button>

            <!-- PiP -->
            <button
              v-if="supportsPiP"
              type="button"
              class="vp__btn vp__btn--hide-mobile"
              :aria-label="$t('video.pip')"
              :aria-pressed="isPiP"
              @click="togglePiP"
            >
              <PictureInPicture :size="20" />
            </button>

            <!-- Fullscreen -->
            <button
              type="button"
              class="vp__btn"
              :aria-label="$t('video.fullscreen')"
              :aria-pressed="isFullscreen"
              @click="toggleFullscreen"
            >
              <Maximize v-if="!isFullscreen" :size="20" />
              <Minimize v-else :size="20" />
            </button>
          </div>
        </div>
      </div>
    </div>

    <!-- Keyboard hint -->
    <div
      class="vp__hint"
      :class="{ 'is-visible': !recovery && showControls && !isPlaying && showControlHints }"
      aria-hidden="true"
    >
      {{ $t('video.keyboardHint') }}
    </div>

    <!-- Center play button -->
    <Transition name="vp-scale">
      <button
        v-if="!recovery && !isPlaying && !isBuffering"
        type="button"
        class="vp__center-play"
        :aria-label="$t('video.play')"
        @click="togglePlay"
      >
        <Play :size="32" />
      </button>
    </Transition>

    <div class="vp__recovery" :class="{ 'is-active': recovery }">
      <p class="vp__recovery-message" role="alert" aria-atomic="true">
        {{ recovery === 'failed' ? $t('error.mediaLoadFailed') : '' }}
      </p>
      <button
        v-if="recovery"
        ref="retryButton"
        type="button"
        class="vp__retry"
        :aria-disabled="recovery === 'retrying' || undefined"
        @click="retryPlayback"
      >
        {{ $t(recovery === 'retrying' ? 'common.loading' : 'common.retry') }}
      </button>
    </div>

    <!-- Custom subtitle overlay (cross-browser) -->
    <Transition name="vp-fade">
      <div
        v-if="activeCueHtml && selectedSubtitleLanguage"
        class="vp__subtitle-overlay"
        :style="subtitleOverlayStyle"
        aria-live="polite"
        role="status"
      >
        <SafeHtml as="span" class="vp__subtitle-text" :html="activeCueHtml" />
      </div>
    </Transition>

    <!-- Loading spinner -->
    <Transition name="vp-fade">
      <div v-if="isBuffering && !recovery" class="vp__loader">
        <span class="spinner spinner-lg" />
      </div>
    </Transition>

    <!-- Panel backdrop (mobile) -->
    <Transition name="vp-fade">
      <div
        v-if="showSettings || showSubtitlePicker"
        ref="panelBackdropRef"
        class="vp__panel-backdrop"
        role="button"
        tabindex="0"
        :aria-label="$t('common.close')"
        @click="closeAllPanels"
        @keydown.enter.prevent="closeAllPanels"
        @keydown.space.prevent="closeAllPanels"
      />
    </Transition>

    <!-- Settings panel -->
    <Transition name="vp-panel">
      <div
        v-if="showSettings"
        :id="settingsPanelId"
        v-click-outside="{ handler: () => (showSettings = false), include: [settingsBtnRef] }"
        class="vp__panel vp__panel--settings"
        role="dialog"
        :aria-label="$t('video.settings')"
        :aria-modal="isPanelModal || undefined"
        @focusout="onPanelFocusOut"
        @click.stop
      >
        <div class="vp__panel-head">
          <span class="vp__panel-title">{{ $t('video.settings') }}</span>
          <button
            type="button"
            class="vp__btn vp__btn--close"
            :aria-label="$t('common.close')"
            @click="showSettings = false"
          >
            <X :size="18" />
          </button>
        </div>
        <div class="vp__panel-section">
          <div class="vp__panel-label">{{ $t('video.playbackSpeed') }}</div>
          <div class="vp__panel-chips">
            <button
              v-for="speed in PLAYBACK_SPEEDS"
              :key="speed"
              type="button"
              class="vp__chip"
              :class="{ 'is-active': playbackRate === speed }"
              :aria-pressed="playbackRate === speed"
              @click="setPlaybackRate(speed)"
            >
              {{ speed }}x
            </button>
          </div>
        </div>

        <div class="vp__panel-section">
          <div class="vp__panel-label">{{ $t('video.loop') }}</div>
          <div class="vp__panel-chips">
            <button
              type="button"
              class="vp__chip"
              :class="{ 'is-active': loopEnabled }"
              :aria-pressed="loopEnabled"
              @click="setLoopEnabled(true)"
            >
              {{ $t('video.loopOn') }}
            </button>
            <button
              type="button"
              class="vp__chip"
              :class="{ 'is-active': !loopEnabled }"
              :aria-pressed="!loopEnabled"
              @click="setLoopEnabled(false)"
            >
              {{ $t('video.loopOff') }}
            </button>
          </div>
        </div>

        <div v-if="normalizedSubtitles.length" class="vp__panel-section">
          <div class="vp__panel-label">{{ $t('video.subtitles') }}</div>
          <div class="vp__panel-chips">
            <button
              type="button"
              class="vp__chip"
              :class="{ 'is-active': !selectedSubtitleLanguage }"
              :aria-pressed="!selectedSubtitleLanguage"
              @click="setSubtitleLanguage(null)"
            >
              {{ $t('video.subtitlesOff') }}
            </button>
            <button
              v-for="track in subtitleOptions"
              :key="`sub-${track.language}`"
              type="button"
              class="vp__chip"
              :class="{ 'is-active': selectedSubtitleLanguage === track.language }"
              :aria-pressed="selectedSubtitleLanguage === track.language"
              :aria-busy="track.status === 'loading' || undefined"
              @click="selectSubtitle(track)"
            >
              {{ track.label }}
            </button>
          </div>

          <!-- Subtitle style controls (visible when a subtitle is selected) -->
          <template v-if="selectedSubtitleLanguage">
            <!-- Font size -->
            <div class="vp__panel-sub">
              <div class="vp__panel-label">
                <Type :size="12" style="vertical-align: -1px" />
                {{ $t('video.subtitleFontSize') }}
              </div>
              <div class="vp__panel-slider-row">
                <span>A</span>
                <input
                  type="range"
                  class="vp__slider vp__slider--panel"
                  min="75"
                  max="200"
                  step="5"
                  :value="Math.round(subtitleFontSize * 100)"
                  :aria-label="$t('video.subtitleFontSize')"
                  @input="handleSubtitleFontSizeInput"
                />
                <span style="font-size: 1.15em; font-weight: 600">A</span>
              </div>
            </div>

            <!-- Font color -->
            <div class="vp__panel-sub">
              <div class="vp__panel-label">{{ $t('video.subtitleColor') }}</div>
              <div class="vp__color-swatches">
                <button
                  v-for="c in SUBTITLE_COLORS"
                  :key="`fc-${c.value}`"
                  type="button"
                  class="vp__swatch"
                  :class="{ 'is-active': subtitleColor === c.value }"
                  :style="{ '--swatch-color': c.value }"
                  :aria-label="c.label"
                  :aria-pressed="subtitleColor === c.value"
                  @click="updateSubtitleColor(c.value)"
                />
              </div>
            </div>

            <!-- Background color + opacity -->
            <div class="vp__panel-sub">
              <div class="vp__panel-label">{{ $t('video.subtitleBgColor') }}</div>
              <div class="vp__color-swatches">
                <button
                  v-for="c in SUBTITLE_BG_COLORS"
                  :key="`bg-${c.value}`"
                  type="button"
                  class="vp__swatch"
                  :class="{ 'is-active': subtitleBgColor === c.value }"
                  :style="{ '--swatch-color': c.value }"
                  :aria-label="c.label"
                  :aria-pressed="subtitleBgColor === c.value"
                  @click="updateSubtitleBgColor(c.value)"
                />
              </div>
              <div class="vp__panel-slider-row">
                <span>{{ $t('video.subtitleBgOpacity') }}</span>
                <input
                  type="range"
                  class="vp__slider vp__slider--panel"
                  min="0"
                  max="100"
                  step="5"
                  :value="Math.round(subtitleBgOpacity * 100)"
                  :aria-label="$t('video.subtitleBgOpacity')"
                  @input="handleSubtitleBgOpacityInput"
                />
              </div>
            </div>

            <!-- Text shadow -->
            <div class="vp__panel-sub">
              <div class="vp__panel-label">{{ $t('video.subtitleShadow') }}</div>
              <div class="vp__panel-chips">
                <button
                  v-for="s in SUBTITLE_SHADOWS"
                  :key="`sh-${s.value}`"
                  type="button"
                  class="vp__chip"
                  :class="{ 'is-active': subtitleShadow === s.value }"
                  :aria-pressed="subtitleShadow === s.value"
                  @click="updateSubtitleShadow(s.value)"
                >
                  {{ $t(s.labelKey) }}
                </button>
              </div>
            </div>

            <!-- Alignment -->
            <div class="vp__panel-sub">
              <div class="vp__panel-label">{{ $t('video.subtitleAlign') }}</div>
              <div class="vp__align-group">
                <button
                  type="button"
                  class="vp__btn vp__btn--align"
                  :class="{ 'is-active': subtitleAlign === 'left' }"
                  :aria-label="$t('video.subtitleAlignLeft')"
                  :aria-pressed="subtitleAlign === 'left'"
                  @click="updateSubtitleAlign('left')"
                >
                  <AlignLeft :size="16" />
                </button>
                <button
                  type="button"
                  class="vp__btn vp__btn--align"
                  :class="{ 'is-active': subtitleAlign === 'center' }"
                  :aria-label="$t('video.subtitleAlignCenter')"
                  :aria-pressed="subtitleAlign === 'center'"
                  @click="updateSubtitleAlign('center')"
                >
                  <AlignCenter :size="16" />
                </button>
                <button
                  type="button"
                  class="vp__btn vp__btn--align"
                  :class="{ 'is-active': subtitleAlign === 'right' }"
                  :aria-label="$t('video.subtitleAlignRight')"
                  :aria-pressed="subtitleAlign === 'right'"
                  @click="updateSubtitleAlign('right')"
                >
                  <AlignRight :size="16" />
                </button>
              </div>
            </div>

            <!-- Vertical position -->
            <div class="vp__panel-sub">
              <div class="vp__panel-label">{{ $t('video.subtitlePosition') }}</div>
              <div class="vp__panel-slider-row">
                <span>{{ $t('video.subtitlePositionDefault') }}</span>
                <input
                  type="range"
                  class="vp__slider vp__slider--panel"
                  min="0"
                  max="5"
                  step="1"
                  :value="subtitleOffset"
                  :aria-label="$t('video.subtitlePosition')"
                  @input="handleSubtitleOffsetInput"
                />
                <span>{{ $t('video.subtitlePositionUp') }}</span>
              </div>
            </div>

            <!-- Preview -->
            <div class="vp__panel-sub">
              <div class="vp__panel-label">{{ $t('video.subtitlePreview') }}</div>
              <div class="vp__subtitle-preview-wrap">
                <span class="vp__subtitle-preview" :style="subtitlePreviewStyle">
                  {{ $t('video.subtitlePreviewText') }}
                </span>
              </div>
            </div>

            <!-- Reset -->
            <div class="vp__panel-sub">
              <button type="button" class="vp__chip vp__chip--reset" @click="resetSubtitleStyles">
                <RotateCcw :size="12" />
                {{ $t('video.subtitleReset') }}
              </button>
            </div>
          </template>
        </div>

        <div v-if="qualities.length > 1" class="vp__panel-section">
          <div class="vp__panel-label">{{ $t('video.quality') }}</div>
          <div class="vp__panel-chips">
            <button
              v-for="q in qualities"
              :key="q"
              type="button"
              class="vp__chip"
              :class="{ 'is-active': currentQuality === q }"
              :aria-pressed="currentQuality === q"
              @click="setQuality(q)"
            >
              {{ q }}
            </button>
          </div>
        </div>
      </div>
    </Transition>

    <!-- Subtitle picker -->
    <Transition name="vp-panel">
      <div
        v-if="showSubtitlePicker"
        :id="subtitlePanelId"
        v-click-outside="{
          handler: () => (showSubtitlePicker = false),
          include: [subtitleBtnRef],
        }"
        class="vp__panel vp__panel--subs"
        role="dialog"
        :aria-label="$t('video.subtitles')"
        :aria-modal="isPanelModal || undefined"
        @focusout="onPanelFocusOut"
        @click.stop
      >
        <div class="vp__panel-head">
          <span class="vp__panel-title">{{ $t('video.subtitles') }}</span>
          <button
            type="button"
            class="vp__btn vp__btn--close"
            :aria-label="$t('common.close')"
            @click="showSubtitlePicker = false"
          >
            <X :size="18" />
          </button>
        </div>
        <button
          type="button"
          class="vp__sub-item"
          :class="{ 'is-active': !selectedSubtitleLanguage }"
          :aria-pressed="!selectedSubtitleLanguage"
          @click="setSubtitleLanguage(null)"
        >
          <span class="vp__sub-check" :class="{ visible: !selectedSubtitleLanguage }">✓</span>
          {{ $t('video.subtitlesOff') }}
        </button>
        <button
          v-for="track in subtitleOptions"
          :key="`pick-${track.language}`"
          type="button"
          class="vp__sub-item"
          :class="{ 'is-active': selectedSubtitleLanguage === track.language }"
          :aria-pressed="selectedSubtitleLanguage === track.language"
          :aria-busy="track.status === 'loading' || undefined"
          @click="selectSubtitle(track)"
        >
          <span
            class="vp__sub-check"
            :class="{ visible: selectedSubtitleLanguage === track.language }"
          >
            ✓
          </span>
          {{ track.label }}
        </button>
        <div v-if="selectedSubtitleLanguage" class="vp__panel-sub">
          <div class="vp__panel-label">{{ $t('video.subtitlePosition') }}</div>
          <div class="vp__panel-slider-row">
            <span>{{ $t('video.subtitlePositionDefault') }}</span>
            <input
              type="range"
              class="vp__slider vp__slider--panel"
              min="0"
              max="5"
              step="1"
              :value="subtitleOffset"
              :aria-label="$t('video.subtitlePosition')"
              @input="handleSubtitleOffsetInput"
            />
            <span>{{ $t('video.subtitlePositionUp') }}</span>
          </div>
          <div class="vp__panel-slider-row" style="margin-top: 0.5rem">
            <span>A</span>
            <input
              type="range"
              class="vp__slider vp__slider--panel"
              min="75"
              max="200"
              step="5"
              :value="Math.round(subtitleFontSize * 100)"
              :aria-label="$t('video.subtitleFontSize')"
              @input="handleSubtitleFontSizeInput"
            />
            <span style="font-size: 1.15em; font-weight: 600">A</span>
          </div>
        </div>
      </div>
    </Transition>
  </div>
</template>
<script setup lang="ts">
import {
  ref,
  computed,
  onMounted,
  onActivated,
  onDeactivated,
  onBeforeUnmount,
  watch,
  watchPostEffect,
  getCurrentInstance,
  useTemplateRef,
} from 'vue'
import { useI18n } from 'vue-i18n'
import {
  Play,
  Pause,
  Volume2,
  Volume1,
  VolumeX,
  Settings,
  Maximize,
  Minimize,
  PictureInPicture,
  Sun,
  FastForward,
  Rewind,
  AlignLeft,
  AlignCenter,
  AlignRight,
  Type,
  X,
  RotateCcw,
} from '@lucide/vue'
import SafeHtml from '@/components/ui/SafeHtml.vue'
import { useVideoSettings } from '@/composables/useVideoSettings'
import { useVideoGestures } from '@/composables/useVideoGestures'
import { findChangedTouch } from '@/utils/touch'
import { useVideoPlayback } from './video-player/useVideoPlayback'
import { useVideoPanels } from './video-player/useVideoPanels'
import { useSubtitleFallback } from './video-player/useSubtitleFallback'
import {
  buildSubtitleOverlayStyle,
  buildSubtitlePreviewStyle,
  CONTROLS_HIDE_DELAY,
  extractActiveCueHtml,
  formatTime,
  normalizeVolumeInput,
  normalizeSubtitleTracks,
  pickDefaultSubtitle,
  PLAYBACK_SPEEDS,
  resolveDisplayPercent,
  resolveKeyboardSeekTime,
  resolvePlayedPercent,
  resolveSeekFromPoint,
  shouldIgnoreVideoShortcut,
  SUBTITLE_BG_COLORS,
  SUBTITLE_COLORS,
  SUBTITLE_SHADOWS,
  VOLUME_STEP,
  type NormalizedSubtitleTrack,
  type SubtitleTrack,
} from './video-player/videoPlayerModel'

interface Props {
  src: string
  suspended?: boolean
  poster?: string | undefined
  playsinline?: boolean
  loop?: boolean
  preload?: 'auto' | 'metadata' | 'none'
  subtitles?: SubtitleTrack[] | null | undefined
}

const props = withDefaults(defineProps<Props>(), {
  playsinline: true,
  loop: false,
  preload: 'metadata',
  subtitles: null,
})

const emit = defineEmits<{
  ready: []
  play: []
  pause: []
  ended: []
  timeupdate: [time: number]
}>()

const videoRef = useTemplateRef<HTMLVideoElement>('videoRef')
const playerElement = useTemplateRef<HTMLElement>('playerElement')
const progressRef = useTemplateRef<HTMLElement>('progressRef')
const settingsBtnRef = useTemplateRef<HTMLElement>('settingsBtnRef')
const subtitleBtnRef = useTemplateRef<HTMLElement>('subtitleBtnRef')
const panelBackdropRef = useTemplateRef<HTMLElement>('panelBackdropRef')
const retryButton = useTemplateRef<HTMLButtonElement>('retryButton')
const deactivated = ref(false)
const isPiP = ref(false)
const isSuspended = computed(() => props.suspended || deactivated.value)
let subtitleMetadataSource: string | null = null
const {
  isPlaying,
  isBuffering,
  recovery,
  currentTime,
  duration,
  bufferedPercent,
  mediaEvents,
  togglePlay,
  retryPlayback,
} = useVideoPlayback({
  source: () => props.src,
  suspended: () => props.suspended || (deactivated.value && !isPiP.value),
  video: videoRef,
  player: playerElement,
  retryButton,
  resetView: resetPlaybackView,
  playbackEvents: {
    play: () => {
      emit('play')
      startControlsTimer()
    },
    pause: () => {
      emit('pause')
      stopControlsTimer()
    },
    ended: () => emit('ended'),
    ready: () => {
      subtitleMetadataSource = props.src
      emit('ready')
      applySubtitleMode()
    },
    timeupdate: (time) => emit('timeupdate', time),
    canplay: clearSeekPending,
    seeking: onSeeking,
    seeked: onSeeked,
  },
})
const currentQuality = ref('auto')
const isFullscreen = ref(false)
const showControls = ref(true)
const showControlHints = ref(true)
const isSeeking = ref(false)
let seekTouchId: number | null = null
const isSeekPending = ref(false)
const seekPreviewPercent = ref<number | null>(null)
const selectedSubtitleLanguage = ref<string | null>(null)
let subtitlesDisabled = false
const qualities = ref<string[]>(['auto'])
const activeCueHtml = ref('')

const playerUid = getCurrentInstance()?.uid ?? 0
const settingsPanelId = `vp-settings-panel-${playerUid}`
const subtitlePanelId = `vp-subtitle-panel-${playerUid}`
const {
  isPanelModal,
  onPanelFocusOut,
  showSettings,
  showSubtitlePicker,
  toggleSettingsPanel,
  toggleSubtitlePicker,
  closeAllPanels,
} = useVideoPanels({
  settings: { id: settingsPanelId, trigger: settingsBtnRef },
  subtitles: { id: subtitlePanelId, trigger: subtitleBtnRef },
  backdrop: panelBackdropRef,
  suspended: () => isSuspended.value,
  fullscreen: () => isFullscreen.value,
})

let controlsTimeout: ReturnType<typeof setTimeout> | null = null
let seekPendingTimeout: ReturnType<typeof setTimeout> | null = null
let hintTimeout: ReturnType<typeof setTimeout> | null = null
let activeCueTrack: TextTrack | null = null

const { locale, t } = useI18n()

const {
  settings: videoSettings,
  setVolume: updateVolume,
  setMuted: updateMuted,
  setPlaybackRate: updatePlaybackRate,
  setLoop: updateLoop,
  setBrightness: updateBrightness,
  setSubtitleLanguage: updateSubtitleLanguage,
  setSubtitleOffset: updateSubtitleOffset,
  setSubtitleFontSize: updateSubtitleFontSize,
  setSubtitleColor: updateSubtitleColor,
  setSubtitleBgColor: updateSubtitleBgColor,
  setSubtitleBgOpacity: updateSubtitleBgOpacity,
  setSubtitleShadow: updateSubtitleShadow,
  setSubtitleAlign: updateSubtitleAlign,
} = useVideoSettings()

const volume = computed(() => videoSettings.value.volume)
const isMuted = computed(() => videoSettings.value.muted)
const playbackRate = computed(() => videoSettings.value.playbackRate)
const brightness = computed(() => videoSettings.value.brightness)
const dimVideo = computed(() => isBuffering.value || isSeekPending.value)
const videoFilter = computed(() => {
  const level = dimVideo.value ? brightness.value * 0.7 : brightness.value
  return level === 1 ? undefined : `brightness(${level})`
})
const loopEnabled = computed(() => props.loop || videoSettings.value.loop)
const subtitleOffset = computed(() => videoSettings.value.subtitleOffset)
const subtitleFontSize = computed(() => videoSettings.value.subtitleFontSize)
const subtitleColor = computed(() => videoSettings.value.subtitleColor)
const subtitleBgColor = computed(() => videoSettings.value.subtitleBgColor)
const subtitleBgOpacity = computed(() => videoSettings.value.subtitleBgOpacity)
const subtitleShadow = computed(() => videoSettings.value.subtitleShadow)
const subtitleAlign = computed(() => videoSettings.value.subtitleAlign)

const {
  showVolumeIndicator,
  showBrightnessIndicator,
  showSeekIndicator,
  indicatorValue,
  seekDirection,
  currentBrightness,
  triggerVolumeIndicator,
  triggerSeekIndicator,
  reset: resetGestures,
} = useVideoGestures({
  videoRef,
  containerRef: () => (isSuspended.value ? null : playerElement.value),
  onVolumeChange: (vol) => updateVolume(vol),
  onBrightnessChange: (bright) => updateBrightness(bright),
  onSeek: (time) => {
    if (videoRef.value) videoRef.value.currentTime = time
  },
  onTogglePlay: () => togglePlay(),
  onDoubleTap: () => toggleFullscreen(),
})

const apiBaseUrl = computed(
  () => import.meta.env.VITE_API_ENDPOINT || `${import.meta.env.VITE_API_URL || '/api'}/v1`
)

const playedPercent = computed(() => {
  return resolvePlayedPercent(currentTime.value, duration.value)
})

const displayPercent = computed(() => {
  return resolveDisplayPercent(seekPreviewPercent.value, playedPercent.value)
})

const supportsPiP = computed(() => document.pictureInPictureEnabled)

const subtitleTracks = computed<NormalizedSubtitleTrack[]>(() =>
  normalizeSubtitleTracks({
    tracks: props.subtitles,
    apiBaseUrl: apiBaseUrl.value,
    videoSrc: props.src,
  })
)
const { normalizedSubtitles, subtitleStatus, retrySubtitle } = useSubtitleFallback(subtitleTracks)
const subtitleOptions = computed(() =>
  subtitleTracks.value.map((track) => {
    const status = subtitleStatus(track.src)
    const label = track.label
    if (status === 'failed') return { ...track, status, label: t('video.subtitleRetry', { label }) }
    if (status === 'loading')
      return { ...track, status, label: t('video.subtitleRetrying', { label }) }
    return { ...track, status }
  })
)
const selectedSubtitleFailed = computed(() =>
  subtitleOptions.value.some(
    (track) => track.language === selectedSubtitleLanguage.value && track.status === 'failed'
  )
)

function syncSubtitleSelection(tracks: NormalizedSubtitleTrack[]) {
  if (subtitlesDisabled || !tracks.length) {
    selectedSubtitleLanguage.value = null
    return
  }
  const current = selectedSubtitleLanguage.value
  if (current && tracks.some((t) => t.language === current)) return
  selectedSubtitleLanguage.value = pickDefaultSubtitle({
    tracks,
    preferredLanguage: videoSettings.value.subtitleLanguage,
    locale: locale.value,
  })
}

function detachSubtitleTrack() {
  activeCueTrack?.removeEventListener('cuechange', onCueChange)
  activeCueTrack = null
  activeCueHtml.value = ''
}

function applySubtitleMode() {
  detachSubtitleTrack()
  const textTracks = videoRef.value?.textTracks
  if (!textTracks || recovery.value === 'failed' || isSuspended.value) return
  const target = selectedSubtitleLanguage.value

  for (let i = 0; i < textTracks.length; i += 1) {
    const track = textTracks[i]
    if (!track) continue
    if (!activeCueTrack && target && track.language === target) {
      // 'hidden' loads cues without native rendering — we render our own overlay
      track.mode = 'hidden'
      activeCueTrack = track
      track.addEventListener('cuechange', onCueChange)
      onCueChange()
    } else {
      track.mode = 'disabled'
    }
  }
  // A different track may have finished loading mid-cue, without a new cuechange event.
  onCueChange()
}

function onCueChange() {
  activeCueHtml.value = extractActiveCueHtml(activeCueTrack?.activeCues)
}

/** Reactive style object for the custom subtitle overlay */
const subtitleOverlayStyle = computed(() =>
  buildSubtitleOverlayStyle({
    offset: subtitleOffset.value,
    fontSize: subtitleFontSize.value,
    color: subtitleColor.value,
    backgroundColor: subtitleBgColor.value,
    backgroundOpacity: subtitleBgOpacity.value,
    shadow: subtitleShadow.value,
    align: subtitleAlign.value,
  })
)

/** Preview style for the settings panel */
const subtitlePreviewStyle = computed(() =>
  buildSubtitlePreviewStyle({
    color: subtitleColor.value,
    backgroundColor: subtitleBgColor.value,
    backgroundOpacity: subtitleBgOpacity.value,
    shadow: subtitleShadow.value,
  })
)

function resetPlaybackView() {
  showControls.value = true
  detachSubtitleTrack()
  closeAllPanels()
  stopControlsTimer()
  stopSeekDrag()
  clearSeekPending()
  resetGestures()
}

function onVolumeChange() {
  if (!videoRef.value) return
  updateVolume(videoRef.value.volume)
  updateMuted(videoRef.value.muted)
}

function onSeeking() {
  const dur = duration.value
  if (!isFinite(dur) || dur <= 0) {
    isSeekPending.value = true
    return
  }
  markSeekPending(((videoRef.value?.currentTime ?? 0) / dur) * 100)
}

function onSeeked() {
  if (!isBuffering.value) clearSeekPending()
}

// --- Seek ---

function markSeekPending(percent?: number) {
  if (typeof percent === 'number') seekPreviewPercent.value = Math.min(100, Math.max(0, percent))
  isSeekPending.value = true
  if (seekPendingTimeout) clearTimeout(seekPendingTimeout)
  seekPendingTimeout = setTimeout(() => {
    isSeekPending.value = false
    seekPreviewPercent.value = null
  }, 1200)
}

function clearSeekPending() {
  isSeekPending.value = false
  seekPreviewPercent.value = null
  if (seekPendingTimeout) {
    clearTimeout(seekPendingTimeout)
    seekPendingTimeout = null
  }
}

function seekFromPoint(clientX: number) {
  if (!videoRef.value || !progressRef.value) return
  const rect = progressRef.value.getBoundingClientRect()
  const seek = resolveSeekFromPoint({
    clientX,
    rectLeft: rect.left,
    rectWidth: rect.width,
    duration: duration.value,
    currentTime: currentTime.value,
  })
  if (!seek) return
  currentTime.value = seek.time
  markSeekPending(seek.percent * 100)
  videoRef.value.currentTime = seek.time
  if (Math.abs(seek.delta) > 0.2) {
    triggerSeekIndicator(seek.direction, seek.indicatorSeconds)
  }
}

function handleProgressKeydown(event: KeyboardEvent) {
  if (shouldIgnoreShortcut(event)) return
  seekByKey(event)
}

function seekByKey(event: KeyboardEvent) {
  const video = videoRef.value
  if (!video) return
  const seek = resolveKeyboardSeekTime({
    key: event.key,
    shiftKey: event.shiftKey,
    currentTime: video.currentTime,
    duration: duration.value,
  })
  if (!seek && event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return
  event.preventDefault()
  event.stopPropagation()
  if (!seek || seek.delta === 0) return

  currentTime.value = seek.time
  markSeekPending(seek.percent * 100)
  video.currentTime = seek.time

  if (Math.abs(seek.delta) > 0.2) {
    triggerSeekIndicator(seek.direction, seek.indicatorSeconds)
  }
}

function startSeekDrag(event: MouseEvent | TouchEvent) {
  if (!videoRef.value || isSeeking.value) return
  if ('changedTouches' in event) {
    const touch = event.changedTouches[0]
    if (!touch) return
    seekTouchId = touch.identifier
    document.addEventListener('touchmove', updateSeek, { passive: false })
    document.addEventListener('touchend', stopSeekDrag)
    document.addEventListener('touchcancel', stopSeekDrag)
  } else {
    document.addEventListener('mousemove', updateSeek)
    document.addEventListener('mouseup', stopSeekDrag)
  }
  window.addEventListener('blur', stopSeekDrag)
  isSeeking.value = true
  showControls.value = true
  updateSeek(event)
}

function updateSeek(event: MouseEvent | TouchEvent) {
  if ('buttons' in event && event.type === 'mousemove' && (event.buttons & 1) === 0) {
    stopSeekDrag()
    return
  }
  const point = 'changedTouches' in event ? findChangedTouch(event, seekTouchId) : event
  if (!point) return
  event.preventDefault()
  seekFromPoint(point.clientX)
}

function stopSeekDrag(event?: MouseEvent | TouchEvent | FocusEvent) {
  if (event && 'button' in event && event.button !== 0) return
  if (event && 'changedTouches' in event && !findChangedTouch(event, seekTouchId)) return
  seekTouchId = null
  isSeeking.value = false
  document.removeEventListener('mousemove', updateSeek)
  document.removeEventListener('mouseup', stopSeekDrag)
  document.removeEventListener('touchmove', updateSeek)
  document.removeEventListener('touchend', stopSeekDrag)
  document.removeEventListener('touchcancel', stopSeekDrag)
  window.removeEventListener('blur', stopSeekDrag)
}

// --- Controls ---

function toggleMute() {
  if (!videoRef.value) return
  videoRef.value.muted = !videoRef.value.muted
  triggerVolumeIndicator(videoRef.value.muted ? 0 : Math.round(videoRef.value.volume * 100))
}

function handleVolumeInput(event: Event) {
  if (!videoRef.value || !event.target) return
  const newVol = normalizeVolumeInput((event.target as HTMLInputElement).value)
  if (newVol === null) return
  videoRef.value.volume = newVol
  updateVolume(newVol)
  triggerVolumeIndicator(Math.round(newVol * 100))
  if (newVol > 0) {
    videoRef.value.muted = false
    updateMuted(false)
  }
}

function setPlaybackRate(rate: number) {
  updatePlaybackRate(rate)
  showSettings.value = false
}

function setLoopEnabled(enabled: boolean) {
  updateLoop(enabled)
}

function setQuality(quality: string) {
  currentQuality.value = quality
  showSettings.value = false
}

function selectSubtitle(track: NormalizedSubtitleTrack) {
  if (subtitleStatus(track.src) === 'ready') {
    setSubtitleLanguage(track.language)
    return
  }
  // Keep the same button focused so a failed retry can be repeated without reopening the panel.
  selectedSubtitleLanguage.value = track.language
  retrySubtitle(track)
}

function setSubtitleLanguage(language: string | null) {
  subtitlesDisabled = language === null
  if (language) updateSubtitleLanguage(language)
  selectedSubtitleLanguage.value = language
  showSubtitlePicker.value = false
  showSettings.value = false
}

function handleSubtitleOffsetInput(e: Event) {
  const val = Number((e.target as HTMLInputElement).value)
  updateSubtitleOffset(val)
}

function handleSubtitleFontSizeInput(e: Event) {
  const val = Number((e.target as HTMLInputElement).value)
  updateSubtitleFontSize(val / 100)
}

function handleSubtitleBgOpacityInput(e: Event) {
  const val = Number((e.target as HTMLInputElement).value)
  updateSubtitleBgOpacity(val / 100)
}

function resetSubtitleStyles() {
  updateSubtitleFontSize(1)
  updateSubtitleColor('#ffffff')
  updateSubtitleBgColor('#000000')
  updateSubtitleBgOpacity(0.75)
  updateSubtitleShadow('none')
  updateSubtitleAlign('center')
  updateSubtitleOffset(0)
}

async function togglePiP() {
  if (!videoRef.value || !document.pictureInPictureEnabled) return
  try {
    if (document.pictureInPictureElement === videoRef.value) await document.exitPictureInPicture()
    else await videoRef.value.requestPictureInPicture()
  } catch {
    /* ignore */
  }
}

async function toggleFullscreen() {
  if (!playerElement.value) return
  try {
    if (document.fullscreenElement === playerElement.value) await document.exitFullscreen()
    else await playerElement.value.requestFullscreen()
  } catch {
    /* ignore */
  }
}

// --- Timer / visibility ---

function startControlsTimer() {
  stopControlsTimer()
  controlsTimeout = setTimeout(() => {
    if (isPlaying.value) showControls.value = false
  }, CONTROLS_HIDE_DELAY)
}

function stopControlsTimer() {
  if (controlsTimeout) {
    clearTimeout(controlsTimeout)
    controlsTimeout = null
  }
}

function handleMouseMove() {
  showControls.value = true
  if (isPlaying.value) startControlsTimer()
}

function handleMouseLeave() {
  if (isPlaying.value) startControlsTimer()
}

function startHintTimer() {
  showControlHints.value = true
  if (hintTimeout) clearTimeout(hintTimeout)
  hintTimeout = setTimeout(() => {
    showControlHints.value = false
  }, 2600)
}

// --- Keyboard ---

function shouldIgnoreShortcut(event: KeyboardEvent) {
  return isSuspended.value || recovery.value !== null || shouldIgnoreVideoShortcut(event)
}

function handleKeydown(event: KeyboardEvent) {
  if (!videoRef.value || event.shiftKey || shouldIgnoreShortcut(event)) return
  const isPlayerFocused = playerElement.value?.contains(document.activeElement)
  if (!isPlayerFocused && document.activeElement?.tagName !== 'BODY') return
  if (event.key !== 'Escape' && document.activeElement?.matches('input, select, textarea')) return
  if (
    event.key === ' ' &&
    document.activeElement?.matches('button, input, select, textarea, a[href], [role="button"]')
  )
    return

  switch (event.key) {
    case 'Escape':
      if (showSettings.value || showSubtitlePicker.value) {
        event.preventDefault()
        closeAllPanels()
      }
      break
    case ' ':
    case 'k':
      event.preventDefault()
      if (!event.repeat) togglePlay()
      break
    case 'ArrowLeft':
    case 'ArrowRight':
      seekByKey(event)
      break
    case 'ArrowUp':
      event.preventDefault()
      videoRef.value.volume = Math.min(1, videoRef.value.volume + VOLUME_STEP)
      triggerVolumeIndicator(Math.round(videoRef.value.volume * 100))
      break
    case 'ArrowDown':
      event.preventDefault()
      videoRef.value.volume = Math.max(0, videoRef.value.volume - VOLUME_STEP)
      triggerVolumeIndicator(Math.round(videoRef.value.volume * 100))
      break
    case 'm':
      event.preventDefault()
      if (!event.repeat) toggleMute()
      break
    case 'f':
      event.preventDefault()
      if (!event.repeat) toggleFullscreen()
      break
  }
}

const handleFullscreenChange = () => {
  isFullscreen.value = document.fullscreenElement === playerElement.value
}

// --- Lifecycle ---

defineExpose({
  dismissPanel() {
    if (!showSettings.value && !showSubtitlePicker.value) return false
    closeAllPanels()
    return true
  },
})

onMounted(() => {
  startHintTimer()
  document.addEventListener('fullscreenchange', handleFullscreenChange)
})

onActivated(() => {
  deactivated.value = false
})

// A converted URL replaces a text track, but must not undo a later choice of Off.
watch(subtitleTracks, syncSubtitleSelection, { immediate: true })

onDeactivated(() => {
  deactivated.value = true
})

watchPostEffect((onCleanup) => {
  if (isSuspended.value) return
  document.addEventListener('keydown', handleKeydown)
  onCleanup(() => document.removeEventListener('keydown', handleKeydown))
})

watch(
  brightness,
  (value) => {
    currentBrightness.value = value
  },
  { immediate: true, flush: 'sync' }
)

watch(
  [normalizedSubtitles, () => props.src, locale],
  ([tracks, source], [, previousSource]) => {
    if (source !== previousSource) {
      subtitleMetadataSource = null
      subtitlesDisabled = false
      selectedSubtitleLanguage.value = null
    }
    syncSubtitleSelection(tracks)
  },
  { immediate: true }
)

watch(
  [normalizedSubtitles, selectedSubtitleLanguage, isSuspended],
  () => {
    if (isSuspended.value) detachSubtitleTrack()
    else if (subtitleMetadataSource === props.src) applySubtitleMode()
  },
  { immediate: true, flush: 'post' }
)

onBeforeUnmount(() => {
  detachSubtitleTrack()
  document.removeEventListener('fullscreenchange', handleFullscreenChange)
  stopControlsTimer()
  stopSeekDrag()
  clearSeekPending()
  if (hintTimeout) {
    clearTimeout(hintTimeout)
    hintTimeout = null
  }
})
</script>

<style scoped src="./video-player/video-player-view.css"></style>
