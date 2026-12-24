// Real pictures of the video, small: each is a copy of the stage held at its moment, so nothing is captured and a frame
// is as sharp as the page. The copies live in shadow trees, where no selector of video.json, and no comment, finds them.

import { HEIGHT, WIDTH, createPicture } from './stage.js'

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

export function createFilm(stage) {
  const style = pageStyle()
  const scripted = stage.animations.filter((animation) => !(animation instanceof CSSAnimation) && !animation.effect.pseudoElement)
  const order = new Map([...stage.main.querySelectorAll('*')].map((element, index) => [element, index]))

  // still is one copy, in `root`. An animation a script made is not copied with its element, so it is made again on it.
  function still(root) {
    const frame = document.createElement('div')
    const main = stage.main.cloneNode(true)
    const elements = [...main.querySelectorAll('*')]
    for (const each of elements) if (each.matches('script, iframe, video, audio')) each.remove()
    frame.append(main)
    root.append(frame)
    const again = scripted.map(({ effect }) => elements[order.get(effect.target)].animate(effect.getKeyframes(), effect.getTiming()))
    const picture = createPicture(main, [...new Set([...main.getAnimations({ subtree: true }), ...again])])
    return { frame, picture }
  }

  // createStrip fills a box with frames of one step, side by side, the last as the step ends.
  return function createStrip() {
    const host = document.createElement('div')
    host.className = 'strip'
    host.setAttribute('aria-hidden', 'true')
    const root = host.attachShadow({ mode: 'open' })
    root.adoptedStyleSheets = [style]
    let stills = []
    return {
      host,
      draw({ at, until }, video, timing, width, height) {
        const scale = height / HEIGHT
        const wide = WIDTH * scale
        const count = Math.max(1, Math.floor(width / wide))
        while (stills.length > count) stills.pop().frame.remove()
        while (stills.length < count) stills.push(still(root))
        stills.forEach(({ frame, picture }, index) => {
          // The frames share the box's width, with the picture's own paper between them. A step too short for a whole
          // one shows the left of it, where a line of text begins.
          const room = width / count
          frame.style.cssText = `position: absolute; top: 0; left: ${index * room}px; width: ${room}px; height: 100%; overflow: hidden`
          frame.firstChild.style.width = `${WIDTH}px`
          frame.firstChild.style.height = `${HEIGHT}px`
          picture.take(video, timing)
          picture.hold(index === count - 1 ? until - 1 : at + ((until - at) * (index + 0.8)) / count)
          frame.firstChild.style.zoom = scale
          frame.firstChild.style.left = `${Math.max(0, (room - wide) / 2) / scale}px`
        })
      }
    }
  }
}
