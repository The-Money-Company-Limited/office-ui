// Saving: hands a changed file to the Cool Computers comment script, which publishes it as the site's next release for
// someone who may edit the site. One save is out at a time, and the newest contents win.
//
//   const saver = createSaver({ path, onAccess, onStatus, onChanged })
//   saver.save(text)
//
// onAccess(canSave) is told whether this person may save, whenever the answer changes. onStatus({ text, unsaved }) is
// told what to show; with `unsaved`, the contents that could not be saved, saving has ended until the page loads again.
// onChanged() is told that the site was published by someone else while nothing here waits to be saved.

const WAIT_MS = 800 // a run of changes is one save
const RETRY_MS = 4000
const HELLO_MS = 3000

const ENDED = {
  conflict: 'This video was changed somewhere else.',
  signed_out: 'Your sign-in ended.',
  forbidden: 'You can no longer edit this video.',
  read_only: 'This video can no longer be edited here.',
  too_large: 'This video is too large to save here.'
}

export function createSaver({ path, onAccess, onStatus, onChanged }) {
  let version = '' // the release the contents here come from
  let canSave = false
  let answered = false
  let waiting = null // contents not sent yet
  let sent = null // { id, text } on its way
  let stopped = false
  let timer = 0

  const send = (message, transfer) => window.postMessage({ cool: 'doc', ...message }, location.origin, transfer)

  function hello() {
    if (answered) return
    send({ type: 'hello' })
    setTimeout(hello, HELLO_MS)
  }

  function end(text) {
    stopped = true
    onStatus({ text: `${text} Your last change isn't saved.`, unsaved: waiting ?? sent.text })
  }

  function flush() {
    clearTimeout(timer)
    if (stopped || (!sent && waiting === null)) return
    // A save that failed on the way goes again under its own id, so it can never be published twice.
    sent ??= { id: crypto.randomUUID(), text: waiting }
    if (sent.text === waiting) waiting = null
    const bytes = new TextEncoder().encode(sent.text).buffer
    onStatus({ text: 'Saving…' })
    send({ type: 'save', id: sent.id, base: version, files: [{ path, bytes }] }, [bytes])
  }

  window.addEventListener('message', (event) => {
    const message = event.data
    if (event.source !== window || event.origin !== location.origin || !message || message.cool !== 'doc') return
    if (message.type === 'access') {
      answered = true
      version ||= message.version
      if (message.canSave !== canSave) onAccess((canSave = message.canSave))
    } else if (message.type === 'saved' && message.id === sent?.id) {
      version = message.version
      sent = null
      if (waiting === null) onStatus({ text: 'Saved' })
      else flush()
    } else if (message.type === 'save_failed' && message.id === sent?.id) {
      if (message.reason === 'offline' || message.reason === 'error') {
        onStatus({ text: "Couldn't save yet. Trying again…" })
        timer = setTimeout(flush, Math.max(RETRY_MS, (message.retryAfter || 0) * 1000))
      } else {
        end(ENDED[message.reason] || "Couldn't save this video.")
      }
    } else if (message.type === 'changed' && message.version !== version && !sent && waiting === null) {
      onChanged()
    } else if (message.type === 'reload_now' && !sent && waiting === null) {
      location.reload()
    }
  })
  window.addEventListener('beforeunload', (event) => {
    if (!stopped && (sent || waiting !== null)) event.preventDefault()
  })
  hello()

  return {
    save(text) {
      waiting = text
      if (sent || stopped) return
      clearTimeout(timer)
      timer = setTimeout(flush, WAIT_MS)
    },
    // The file as the release this page came from holds it: what a save is based on.
    read: async () => {
      const response = await fetch(`/__cool/document/${version}/${path}`)
      if (!response.ok) throw new Error(`${path} answered ${response.status}`)
      return response.text()
    },
    // The page loads again as soon as no comment being written on it would be lost, unless it has been changed by then.
    reload: () => send({ type: 'reload' })
  }
}
