<template>
  <div class="contact-page">
    <PageHeroShell
      class="contact-hero"
      :title="$t('contact.title')"
      :subtitle="$t('contact.subtitle')"
    >
      <template #actions
        ><RouterLink to="/community" class="page-inline-cta"
          >{{ $t('nav.community') }} ↗</RouterLink
        ></template
      >
    </PageHeroShell>
    <form class="contact-workflow" @input="submissionResult = null" @submit.prevent="handleSubmit">
      <fieldset class="contact-topics" :disabled="isSubmitting">
        <legend>{{ $t('contact.topicTitle') }}</legend>
        <div class="contact-topic-grid">
          <label
            v-for="(topic, index) in topics"
            :key="topic.value"
            class="contact-choice"
            :class="{ 'is-selected': selectedTopic === topic.value }"
          >
            <input v-model="selectedTopic" type="radio" name="contact-topic" :value="topic.value" />
            <small>0{{ index + 1 }}</small
            ><span>{{ topic.label }}</span
            ><Check :size="16" />
          </label>
        </div>
      </fieldset>
      <fieldset class="contact-fields" :disabled="isSubmitting">
        <legend class="sr-only">{{ $t('contact.message') }}</legend>
        <div class="contact-form__split">
          <div class="form-group">
            <label for="contact-name">{{ $t('contact.name') }}</label><Input
              id="contact-name"
              v-model="form.name"
              autocomplete="name"
              maxlength="100"
              required
            />
          </div>
          <div class="form-group">
            <label for="contact-email">{{ $t('contact.email') }}</label><Input
              id="contact-email"
              v-model="form.email"
              type="email"
              autocomplete="email"
              required
            />
          </div>
        </div>
        <div class="form-group">
          <label for="contact-subject">{{ $t('contact.subject') }}</label><Input
            id="contact-subject"
            v-model="form.subject"
            maxlength="200"
            required
          />
        </div>
        <div class="form-group">
          <label for="contact-message">{{ $t('contact.message') }}</label><Textarea
            id="contact-message"
            v-model="form.message"
            :rows="7"
            maxlength="10000"
            required
            @focus="revealMessageOnFocus"
          />
        </div>
        <p
          v-if="submissionResult === 'error' || submissionResult === 'unconfirmed'"
          class="contact-result contact-result--error"
          role="alert"
        >
          {{ $t(submissionResult === 'unconfirmed' ? 'contact.unconfirmed' : 'contact.error') }}
        </p>
        <p v-else-if="submissionResult === 'success'" class="contact-result" role="status">
          {{ $t('contact.success') }}
        </p>
        <div class="contact-submit">
          <Button type="submit" :loading="isSubmitting" :disabled="isSubmitting"
            >{{ isSubmitting ? $t('contact.sending') : $t('contact.send')
            }}<ArrowUpRight :size="18"
          /></Button>
        </div>
      </fieldset>
    </form>
    <aside class="contact-private-note">
      <div>
        <h2>{{ $t('contact.privateTitle') }}</h2>
        <p>{{ $t('contact.privateBody') }}</p>
      </div>
      <a href="/.well-known/security.txt" class="page-inline-cta"
        >{{ $t('contact.privateAction') }} ↗</a
      >
    </aside>
  </div>
</template>
<script setup lang="ts">
import { computed, nextTick, onActivated, onBeforeUnmount, onDeactivated, reactive, ref } from 'vue'
import { onBeforeRouteLeave, RouterLink } from 'vue-router'
import { useI18n } from 'vue-i18n'
import { defaultWindow, useEventListener } from '@vueuse/core'
import { ArrowUpRight, Check } from '@lucide/vue'
import { contactService } from '@/api/contactService'
import { useUpdateBlocker } from '@/utils/app-update/updateBlockers'
import { PageHeroShell } from '@/components/appearance'
import Button from '@/components/ui/Button.vue'
import Input from '@/components/ui/Input.vue'
import Textarea from '@/components/ui/Textarea.vue'
const { t } = useI18n()
const selectedTopic = ref('general')
const topics = computed(() => [
  { value: 'general', label: t('contact.topicGeneral') },
  { value: 'bug', label: t('contact.topicIssue') },
  { value: 'feature', label: t('contact.topicSuggestion') },
  { value: 'other', label: t('contact.topicOther') },
])
const form = reactive({ name: '', email: '', subject: '', message: '' })
const isSubmitting = ref(false)
const submissionResult = ref<'success' | 'error' | 'unconfirmed' | null>(null)
const needsProtection = computed(
  () => isSubmitting.value || Object.values(form).some((value) => value.trim())
)
useUpdateBlocker('contact-form', needsProtection)
onBeforeRouteLeave(() => !needsProtection.value || window.confirm(t('contact.leaveDraft')))
useEventListener(
  () => (needsProtection.value ? defaultWindow : null),
  'beforeunload',
  (event) => event.preventDefault()
)
let pendingFocusController: AbortController | null = null
let submissionGeneration = 0
let isActive = true
function releasePageOwnership() {
  isActive = false
  submissionGeneration++
  pendingFocusController?.abort()
  pendingFocusController = null
  isSubmitting.value = false
  submissionResult.value = null
}
onActivated(() => {
  isActive = true
})
onDeactivated(releasePageOwnership)
onBeforeUnmount(releasePageOwnership)
function revealMessageOnFocus(event: FocusEvent) {
  const textarea = event.target as HTMLTextAreaElement
  if (!textarea.matches(':focus-visible')) return
  requestAnimationFrame(() => {
    if (
      textarea.isConnected &&
      document.activeElement === textarea &&
      textarea.matches(':focus-visible')
    )
      textarea.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'instant' })
  })
}
async function handleSubmit(event: Event) {
  if (!isActive || isSubmitting.value) return
  const generation = ++submissionGeneration
  const ownsSubmission = () => isActive && generation === submissionGeneration
  const activeElement = document.activeElement
  const focusedControl =
    activeElement instanceof HTMLElement &&
    event.currentTarget instanceof HTMLFormElement &&
    event.currentTarget.contains(activeElement)
      ? activeElement
      : null
  const focusController = focusedControl ? new AbortController() : null
  if (focusController) {
    pendingFocusController = focusController
    const cancelRestore = () => focusController.abort()
    const options = { capture: true, signal: focusController.signal }
    document.addEventListener('pointerdown', cancelRestore, options)
    document.addEventListener('keydown', cancelRestore, options)
    document.addEventListener(
      'focusin',
      (event) => {
        if (event.target !== focusedControl && event.target !== document.body) cancelRestore()
      },
      options
    )
    window.addEventListener('blur', cancelRestore, { signal: focusController.signal })
  }
  isSubmitting.value = true
  submissionResult.value = null
  try {
    const topic = topics.value.find((item) => item.value === selectedTopic.value)?.label || ''
    const response = await contactService.sendMessage({
      ...form,
      subject: topic + '｜' + form.subject,
    })
    if (!ownsSubmission()) return
    if (response?.success !== true) {
      submissionResult.value = response?.success === false ? 'error' : 'unconfirmed'
      return
    }
    submissionResult.value = 'success'
    Object.assign(form, { name: '', email: '', subject: '', message: '' })
  } catch {
    if (ownsSubmission()) submissionResult.value = 'unconfirmed'
  } finally {
    if (ownsSubmission()) {
      isSubmitting.value = false
      await nextTick()
      if (
        ownsSubmission() &&
        (submissionResult.value === 'error' || submissionResult.value === 'unconfirmed') &&
        focusedControl?.isConnected &&
        !focusController?.signal.aborted &&
        !focusedControl.matches(':disabled') &&
        document.activeElement === document.body &&
        document.hasFocus()
      ) {
        focusedControl.focus()
      }
    }
    focusController?.abort()
    if (pendingFocusController === focusController) pendingFocusController = null
  }
}
</script>
