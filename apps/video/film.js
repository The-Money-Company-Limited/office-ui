// The film: real pictures of the video, side by side over its length. Each is a copy of the stage held at its moment,
// small, so nothing is captured and a frame is as sharp as the page. The copies live in a shadow tree, where no selector
// of video.json, and no comment, can find them.

import { player } from './player.js'

const stage = document.querySelector('.stage')

// The page's own style, for the copies. A sheet from another site cannot be read, and is left out.
function pageStyle() {
  const sheet = new CSSStyleSheet()
  const rules = [...document.styleSheets].flatMap((each) => {
    try {
      return [...each.cssRules].map((rule) => rule.cssText)
    } catch {
      return []
    }
  })
  sheet.replaceSync(rules.filter((rule) => !rule.startsWith('@import')).join('\n'))
  return sheet
}

// copy is the stage with its animations held still. An animation a script made is not copied with its element, so it is
// made again on the copy.
function copy() {
  const made = stage.cloneNode(true)
  const twins = new Map([...stage.querySelectorAll('*')].map((element, index) => [element, index]))
  const elements = [...made.querySelectorAll('*')]
  const scripted = player.animations.filter((animation) => !(animation instanceof CSSAnimation) && !animation.effect.pseudoElement)
  for (const element of elements) if (element.matches('script, iframe, video, audio')) element.remove()
  return {
    element: made,
    camera: made.querySelector('.camera'),
    hold(ms) {
      this.animations ??= [
        ...made.getAnimations({ subtree: true }),
        ...scripted.map(({ effect }) => elements[twins.get(effect.target)].animate(effect.getKeyframes(), effect.getTiming()))
      ]
      for (const animation of this.animations) {
        animation.pause()
        animation.currentTime = ms
      }
      this.camera.style.transform = player.cameraTransform(ms)
    }
  }
}

export function createFilm(host) {
  const root = host.attachShadow({ mode: 'open' })
  let copies = []
  let filling = 0

  // fill makes the frames one at a time, left to right, so the page never stops for them.
  function fill() {
    const { width, height } = host.getBoundingClientRect()
    const scale = height / stage.offsetHeight
    const count = Math.max(1, Math.ceil(width / (stage.offsetWidth * scale)))
    if (copies.length > count) copies.splice(count).forEach(({ element }) => element.remove())
    const next = () => {
      if (copies.length >= count) return
      const index = copies.length
      const frame = copy()
      frame.element.style.cssText = `position: absolute; top: 0; left: ${index * stage.offsetWidth * scale}px; border-radius: 0; box-shadow: none; transform-origin: 0 0; transform: scale(${scale})`
      root.append(frame.element)
      copies.push(frame)
      frame.hold(momentOf(index))
      frame.element.animate({ opacity: [0, 1] }, { duration: 200 })
      filling = requestAnimationFrame(next)
    }
    cancelAnimationFrame(filling)
    filling = requestAnimationFrame(next)
  }

  // A frame shows the moment at its middle.
  function momentOf(index) {
    const { width, height } = host.getBoundingClientRect()
    const wide = (height / stage.offsetHeight) * stage.offsetWidth
    return Math.min(1, ((index + 0.5) * wide) / width) * player.duration
  }

  return {
    open() {
      root.adoptedStyleSheets = [pageStyle()]
      fill()
    },
    // update holds each frame at its moment again, after the video changed.
    update() {
      copies.forEach((frame, index) => frame.hold(momentOf(index)))
    }
  }
}
