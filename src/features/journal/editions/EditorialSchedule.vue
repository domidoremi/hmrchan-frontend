<template>
  <div class="editorial-page editorial-schedule">
    <header class="editorial-page-heading" data-reveal>
      <div>
        <h1>
          {{ t('nav.schedule')
          }}<em v-if="countsKnown">{{ String(events.length).padStart(2, '0') }}</em>
        </h1>
        <button class="text-button" data-action="notifications">
          <JournalIcon name="bookmark" />{{ t('journal.nav.savedSchedule') }} {{ reminders.size }}
        </button>
      </div>
    </header>
    <div class="schedule-book">
      <aside class="schedule-book-cover" data-tilt>
        <div>
          <span>{{ year }}</span><span>{{ t('journal.calendar.taipeiTime') }}</span>
        </div>
        <Transition name="month-turn" mode="out-in"
          ><div :key="month" class="month-turn-face">
            <strong>{{ String(number).padStart(2, '0') }}</strong><span>{{ monthName }}</span
            ><i aria-hidden="true" /></div
        ></Transition>
        <div class="month-navigation">
          <button
            class="icon-button journal-month-prev"
            :aria-label="t('schedule.prevMonth')"
            :disabled="!canStepPrevious"
            @click="stepMonth(-1)"
          >
            <JournalIcon name="arrow-left" /></button
          ><span>{{ year }}.{{ String(number).padStart(2, '0') }}</span
          ><button
            class="icon-button journal-month-next"
            :aria-label="t('schedule.nextMonth')"
            :disabled="!canStepNext"
            @click="stepMonth(1)"
          >
            <JournalIcon name="arrow" />
          </button>
        </div>
      </aside>
      <section class="schedule-pages">
        <div class="schedule-page-tools">
          <button
            ref="allDatesButton"
            class="text-button"
            :class="{ active: activeDay === null }"
            :aria-pressed="activeDay === null"
            @click="$emit('change', 'day', 'all')"
          >
            {{ allDatesLabel }}
            <span v-if="countsKnown">{{ currentEvents.length }}</span></button
          ><button
            ref="savedEventsButton"
            class="text-button"
            :aria-pressed="savedOnly"
            @click="$emit('change', 'saved', savedOnly ? '' : '1')"
          >
            <JournalIcon name="bookmark" />{{ t('journal.nav.savedSchedule') }}</button
          ><button
            class="text-button"
            :aria-pressed="view === 'month'"
            @click="$emit('change', 'calendar', view === 'month' ? 'week' : 'month')"
          >
            <JournalIcon name="grid" />{{ t('schedule.view.month') }}
          </button>
        </div>
        <div :key="month" class="editorial-date-strip" :class="{ expanded: view === 'month' }">
          <button
            v-for="day in days"
            :key="day"
            :data-day="day"
            :tabindex="tabDay === day ? 0 : -1"
            aria-keyshortcuts="ArrowLeft ArrowRight ArrowUp ArrowDown Home End"
            :class="{ active: activeDay === day, today: isToday(day) }"
            :aria-pressed="activeDay === day"
            :aria-current="isToday(day) ? 'date' : undefined"
            :aria-label="dayLabel(day)"
            @click="$emit('change', 'day', String(day))"
            @focus="focusDay(day)"
            @keydown="navigateDay($event, day)"
          >
            <small>{{ weekday(day) }}</small><b>{{ String(day).padStart(2, '0') }}</b
            ><i :class="{ marked: dayEvents(day).length > 0 }" />
          </button>
        </div>
        <div class="schedule-ledger">
          <div v-for="group in groups" :key="group.day" class="schedule-day-group" data-reveal>
            <div class="ledger-date">
              <b>{{ String(group.day).padStart(2, '0') }}</b><span>{{ weekday(group.day) }}</span>
            </div>
            <article v-for="event in group.events" :key="event.id" class="ledger-event">
              <span class="ledger-time"
                >{{ journalEventTimeLabel(event, t) }}<small>{{ event.type }}</small></span
              >
              <div>
                <h2>
                  <button :data-event="event.id">{{ event.title }}</button>
                </h2>
                <p>{{ event.venue }}</p>
                <p v-if="event.description" class="ledger-description">{{ event.description }}</p>
              </div>
              <button
                class="icon-button remind"
                :data-remind="event.id"
                @click="rememberReminderFocus"
                :aria-pressed="reminders.has(event.id)"
                :aria-label="
                  t(
                    reminders.has(event.id)
                      ? 'journal.actions.removeReminderNamed'
                      : 'journal.actions.remindNamed',
                    { title: event.title }
                  )
                "
              >
                <JournalIcon :name="reminders.has(event.id) ? 'check' : 'plus'" />
              </button>
            </article>
          </div>
          <div v-if="!error && !visible.length" class="empty-state">
            <JournalIcon name="calendar" />
            <h3 tabindex="-1">
              {{ loading ? t('common.loading') : t('journal.states.noEvents') }}
            </h3>
            <button
              v-if="countsKnown && activeDay !== null"
              class="text-button"
              @click="showAllEvents"
            >
              {{ allDatesLabel }} <JournalIcon name="arrow" />
            </button>
          </div>
          <slot name="state" />
        </div>
      </section>
    </div>
  </div>
</template>
<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { journalEventTimeLabel } from '../localizedEventTime'
import JournalIcon from '../JournalIcon.vue'
import { useBrowseFilterFocus } from '../useBrowseFilterFocus'
import { useCalendar, type CalendarProps } from './useCalendar'
const props = defineProps<CalendarProps>()
const { t } = useI18n({ useScope: 'global' })
const allDatesLabel = computed(() =>
  t(props.savedOnly ? 'journal.calendar.allDates' : 'journal.calendar.allEvents')
)
const emit = defineEmits<{ change: [key: string, value: string] }>()
const {
  year,
  number,
  days,
  activeDay,
  tabDay,
  focusDay,
  navigateDay,
  countsKnown,
  currentEvents,
  visible,
  groups,
  monthName,
  isToday,
  dayEvents,
  weekday,
  dayLabel,
  canStepPrevious,
  canStepNext,
  stepMonth,
} = useCalendar(props, (key, value) => emit('change', key, value))
const allDatesButton = ref<HTMLButtonElement>()
const savedEventsButton = ref<HTMLButtonElement>()
const rememberReminderFocus = useBrowseFilterFocus(() => [...props.reminders], savedEventsButton)
let resetTrigger: HTMLButtonElement | undefined
watch(
  () => props.selectedDay,
  () => {
    if (resetTrigger && resetTrigger.ownerDocument.activeElement !== resetTrigger)
      resetTrigger = undefined
  }
)
watch(
  () => props.selectedDay,
  () => {
    const trigger = resetTrigger
    resetTrigger = undefined
    if (!trigger || trigger.isConnected || activeDay.value !== null) return
    const ownerDocument = trigger.ownerDocument
    if (ownerDocument.activeElement === ownerDocument.body && allDatesButton.value?.isConnected)
      allDatesButton.value.focus({ preventScroll: true })
  },
  { flush: 'post' }
)
function showAllEvents(event: MouseEvent) {
  const trigger = event.currentTarget
  resetTrigger =
    trigger instanceof HTMLButtonElement && trigger.ownerDocument.activeElement === trigger
      ? trigger
      : undefined
  emit('change', 'day', 'all')
}
</script>
