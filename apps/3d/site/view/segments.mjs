// Keep the same active pill as labels, device orientation and available tools change.
export function segments(group) {
  const slider = group.firstElementChild
  function place() {
    const button = group.querySelector('button[aria-pressed=true]')
    if (!button?.offsetWidth) return
    slider.style.width = button.offsetWidth + 'px'
    slider.style.transform = 'translateX(' + button.offsetLeft + 'px)'
    group.classList.add('ready')
  }
  new ResizeObserver(() => {
    group.classList.remove('ready')
    place()
  }).observe(group)
  return selected => {
    for (const b of group.querySelectorAll('button')) b.setAttribute('aria-pressed', b === selected)
    place()
  }
}
