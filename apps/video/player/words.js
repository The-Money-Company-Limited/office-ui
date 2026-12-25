// The sentence under the picture: what the video says, in place of a voice. It arrives a word at a time, as someone
// says it, and stays until the next. One that asks something can be answered: the answer is a comment on its step, so
// it reaches the agent that asked.

import { list, said } from './plan.js'

export function createWords({ answer }) {
  const element = document.createElement('div')
  element.className = 'said'
  const sentence = element.appendChild(document.createElement('p'))
  sentence.id = 'say'
  sentence.setAttribute('aria-live', 'polite')
  const button = element.appendChild(document.createElement('button'))
  button.type = 'button'
  button.className = 'answer'
  button.textContent = 'Answer'
  button.addEventListener('click', answer)
  let whole = false // being edited: the sentence is one piece of text, and all there
  let heard = false // the page takes comments
  let showing = null // the step whose words are in the element
  let spans = []

  function write(step) {
    showing = step
    const words = step?.say || ''
    spans = whole ? [] : words.split(/(?<=\s)/).map((word) => Object.assign(document.createElement('span'), { textContent: word }))
    if (whole) sentence.textContent = words
    else sentence.replaceChildren(...spans)
    fit()
  }

  // written is what the sentence says now, as a step keeps it.
  const written = () => sentence.textContent.replace(/\s+/g, ' ').trim()

  // A sentence too long for its room is written smaller.
  function fit() {
    sentence.style.fontSize = ''
    const share = element.clientHeight / sentence.offsetHeight
    if (share < 1) sentence.style.fontSize = `${Math.max(0.6, share)}em`
  }

  return {
    element,
    sentence,
    written,
    fit,
    // The page takes comments, or no longer does.
    listen(on) {
      heard = on
    },
    // The editor takes the sentence as one piece of text.
    edit(on) {
      whole = on
      showing = null
    },
    // A video that says nothing has no room for it.
    load(video) {
      element.hidden = !whole && !list(video.steps).some((step) => step.say)
    },
    hold(timing, ms) {
      if (timing?.step !== showing) {
        // Someone writing in it has already written what the step now says.
        if (document.activeElement === sentence && written() === (timing?.step.say || '')) showing = timing.step
        else write(timing?.step)
      }
      if (!timing) return
      const part = said(timing, spans.length, ms)
      button.hidden = !heard || whole || !/\?\s*$/.test(timing.step.say || '')
      button.classList.toggle('is-shown', part(spans.length - 1) === 1)
      spans.forEach((span, index) => {
        const there = part(index)
        span.style.opacity = there === 1 ? '' : there.toFixed(3)
        span.style.filter = there === 1 ? '' : `blur(${((1 - there) * 3).toFixed(2)}px)`
      })
    }
  }
}
