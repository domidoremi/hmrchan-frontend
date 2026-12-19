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
    <form class="contact-workflow" @submit.prevent="handleSubmit" @input="submitted = false">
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
        <p v-if="error" class="contact-result contact-result--error" role="alert">
          {{ $t('contact.error') }}
        </p>
        <p v-else-if="submitted" class="contact-result" role="status">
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
import { computed, nextTick, onBeforeUnmount, onDeactivated, reactive, ref } from 'vue'
import { RouterLink } from 'vue-router'
import { useI18n } from 'vue-i18n'
import { ArrowUpRight, Check } from '@lucide/vue'
import { contactService } from '@/api/contactService'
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
const isSubmitting = ref(false),
  submitted = ref(false),
  error = ref(false)
let pendingFocusController: AbortController | null = null
let submissionController: AbortController | null = null
function cancelPendingSubmission() {
  submissionController?.abort()
  submissionController = null
  pendingFocusController?.abort()
  pendingFocusController = null
  isSubmitting.value = false
}
onBeforeUnmount(cancelPendingSubmission)
onDeactivated(cancelPendingSubmission)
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
  if (isSubmitting.value) return
  const controller = new AbortController()
  submissionController = controller
  const isCurrent = () => submissionController === controller && !controller.signal.aborted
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
  submitted.value = false
  error.value = false
  try {
    const topic = topics.value.find((item) => item.value === selectedTopic.value)?.label || ''
    const response = await contactService.sendMessage(
      {
        ...form,
        subject: topic + '｜' + form.subject,
      },
      { signal: controller.signal }
    )
    if (!isCurrent()) return
    if (!response.success) throw new Error('Contact submission failed')
    submitted.value = true
    Object.assign(form, { name: '', email: '', subject: '', message: '' })
  } catch {
    if (!isCurrent()) return
    error.value = true
  } finally {
    if (isCurrent()) {
      isSubmitting.value = false
      await nextTick()
      if (
        isCurrent() &&
        error.value &&
        focusedControl?.isConnected &&
        !focusController?.signal.aborted &&
        !focusedControl.matches(':disabled') &&
        document.activeElement === document.body &&
        document.hasFocus()
      ) {
        focusedControl.focus()
      }
      if (submissionController === controller) submissionController = null
    }
    focusController?.abort()
    if (pendingFocusController === focusController) pendingFocusController = null
  }
}
</script>
