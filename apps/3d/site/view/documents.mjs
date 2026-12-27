import { maxStepBytes } from '../cad/read-step.mjs'
import { stock } from '../cad/stock.mjs'
import { engine } from './engine.mjs'

const $ = id => document.getElementById(id)

export function documents(activate, back, message) {
  const dialog = $('open-dialog')
  const file = $('step-file')
  let loading

  $('open').onclick = () => dialog.showModal()
  $('close-file').onclick = () => $('close-dialog').showModal()
  $('close-dialog').onclose = event => {
    if (event.target.returnValue === 'close') back()
    event.target.returnValue = ''
  }
  $('choose-step').onclick = () => file.click()
  file.onchange = () => {
    const [item] = file.files
    file.value = ''
    if (item) openFile(item)
  }
  for (const button of dialog.querySelectorAll('[data-blank]')) {
    button.onclick = () => {
      const blank = button.dataset.blank
      const { fields, defaults, title } = stock(blank)
      start({ blank, fields, defaults, title })
    }
  }
  function openFile(item) {
    if (!item.size || item.size > maxStepBytes || !/\.(step|stp)$/i.test(item.name)) {
      return error('Choose a .step or .stp file up to 8 MiB.')
    }
    const title = item.name.replace(/\.(step|stp)$/i, '').replace(/[\p{Cc}\p{Cf}]/gu, '').trim() || 'Imported part'
    start({ title, file: item, fields: [], defaults: {} })
  }

  const zone = $('stage')
  document.addEventListener('dragover', event => {
    if (!event.dataTransfer.types.includes('Files')) return
    event.preventDefault()
    if (!$('open').disabled && !$('open').hidden) zone.classList.add('receiving')
  })
  document.addEventListener('dragleave', event => {
    if (!event.relatedTarget) zone.classList.remove('receiving')
  })
  document.addEventListener('drop', event => {
    zone.classList.remove('receiving')
    if (!event.dataTransfer.types.includes('Files')) return
    event.preventDefault()
    if (loading) return
    if ($('open').hidden) return message('Close this local model before opening another.')
    if ($('open').disabled || document.querySelector('dialog[open]:not(#open-dialog)')) return
    if (!dialog.open) dialog.showModal()
    if (event.dataTransfer.files.length !== 1) return error('Choose one STEP file.')
    openFile(event.dataTransfer.files[0])
  })

  dialog.onclose = () => {
    loading?.stop()
    loading = undefined
    progress()
  }

  function progress(text) {
    $('open-choices').hidden = !!text
    $('open-progress').hidden = !text
    $('open-progress').textContent = text || ''
    $('open-error').hidden = true
  }
  function error(text) {
    progress()
    $('open-error').textContent = text
    $('open-error').hidden = false
  }

  async function start(design) {
    if (loading) return
    const worker = loading = engine(design)
    progress(design.file ? 'Reading and checking the STEP solids…' : 'Preparing the blank…')
    const state = { values: design.defaults, cuts: [] }
    try {
      const model = await worker.run({ state })
      if (worker !== loading || !dialog.open) return
      activate(design, worker, state, model)
      loading = undefined
      dialog.close()
    } catch (e) {
      worker.stop()
      if (worker === loading) {
        loading = undefined
        error(e.message)
      }
    }
  }
}
