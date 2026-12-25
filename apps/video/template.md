# Video

A page that plays. You write what is said, one sentence at a time, and what the picture shows while it is said. The
player works out every time, writes the sentence under the picture, moves the camera and draws with the pen. Nothing is
recorded and nothing is built: change a line, publish, and the video is changed.

| File | What it is |
| --- | --- |
| `video.json` | What is said, and what is shown with it. **Yours** |
| `index.html` | The scenes: ordinary HTML. **Yours** |
| `tools/check.mjs` | Shows you every step, and says what is wrong |
| `tools/export.mjs` | Films the video into an MP4 |
| `player/` | The player, the editor and the default look. Leave it as it is |
| `artifact.json` | Says the site is a video. Leave it as it is |

## video.json

```json
{
  "by": "Claude",
  "steps": [
    { "say": "Checkout took 840 milliseconds. Now it takes 240.", "show": "#result" },
    { "say": "It checked the same session three times.", "show": "#before", "marks": [{ "el": "#pay-check", "shape": "underline", "color": "red" }] },
    { "say": "A session is kept for 60 seconds. Is that short enough?", "show": "#change", "look": "#minute" }
  ]
}
```

A step is one sentence and what is seen with it. All of its fields can be left out:

| Field | What it does |
| --- | --- |
| `say` | The sentence under the picture, at most 140 letters |
| `show` | A selector, or a list of them. A `<section>` takes the place of the one before it; anything inside a section appears in it, and stays |
| `look` | A selector: the camera goes close to it, for this step |
| `marks` | What the pen draws, for this step: each on one element `el`, with a `shape` (`underline`, `ring`, `box`, `strike`, `cross`) or a few words to `write`, and a `color` (`red`, `green`, `blue`, `amber`, `purple`, `ink`). `cool comments leave` takes the same marks |
| `seconds` | How long the step lasts. Leave it out: a step lasts as long as it takes to read and to see |

`by` is the name on the pen.

- The first step is the cover: it is what people see before they press play, and in a preview of the link.
- A sentence that ends in a question mark gets an Answer button. The answer reaches you as a comment on that step.
- Steps can be moved, changed or taken out: nothing else has to change with them.

## index.html

Each `<section>` in `<main>` is a scene, 1280 by 720. Plain HTML already looks right on it: `h1`, `h2`, `p`, lists,
`table`, `img`, and `pre`, where `<ins>` and `<del>` are the lines of a change. `player/look.css` has five more:

| Block | How to write it |
| --- | --- |
| A number that says it | `<p class="big"><span>840</span> <b>240 ms</b></p>` |
| Bars, or a trace | `<ol class="bars" style="--of: 840"><li style="--from: 200; --is: 60">Read the cart <b>60 ms</b></li></ol>` |
| A terminal | `<pre class="terminal">$ npm test` |
| An app in its window | `<figure class="window"><figcaption>shop.example/cart</figcaption><img src="cart.png" alt=""></figure>` |
| A screenshot with places on it | `<section class="shot"><img src="cart.png" alt=""><i id="pay" style="left: 62%; top: 80%; width: 14%; height: 6%"></i></section>` |

A screenshot has nothing in it to point at, so mark the places: `look` and `marks` then take `#pay`. As a `<section>` it
fills the picture; inside a `.window`, use a `<div class="shot">`.

Give what you point at an `id`. Your own styles go in a `<style>` after the stylesheets, each starting with `main`
(`main .price { … }`), so they style the picture and not the player. The colours are variables on `main` (`--accent`,
`--good`, `--bad`, `--paper`, `--text`).

For motion, write an ordinary CSS animation, with no delay to place it in the video: it starts when what it is on
appears. Anything moved by a script, a timer or the clock does not follow the player, and neither does a `<video>` or a
`<canvas>`: use pictures.

## Check it

```
node tools/check.mjs
```

It prints each step with its time, then what is wrong and what to do about it, and makes one picture of every step.
Look at the picture before you publish. It needs Node and a Chrome on this computer, and installs nothing.

## When it is published

People play it, step through it with the arrows, and comment. They drag along the timeline to pick a part of any length,
to play it, link to it or comment on it. A comment on the timeline is about a step or such a part: `anchor.said` is what
the video says where it begins, so look for that sentence in `video.json`; `tools/check.mjs` prints when each step begins,
for a part that goes on over the next ones. Change it, put back only what you changed (`cool files write <site> video.json
--input video.json`; when a scene changed too, copy both files to a folder of their own and `cool files upload <site>
./changed/ /home/runtime/app`, so they go live together), and resolve the comment. The page they have open loads the new
version when it rests, and the steps you changed light up.

Whoever may edit the site also has an Edit button: they rewrite a sentence, move a step, make it longer or delete it, and
each change is published. So fetch `video.json` again before you change it (`cool files read <site> video.json --output
video.json`), and read it once more just before you put it back: when it is no longer the one you started from, make your
change in the newer one, or your copy undoes theirs.

A link can start at a moment, `https://<site>.cool.computer/#t=22`, or be about a part, in seconds: `#t=12.5,19`. It opens
on that part, and Play plays only that.

## An MP4

`tools/export.mjs` films the video at 1920 by 1080. It needs Chrome and FFmpeg and takes a few minutes, so run it on a
Cool Computers VM (Pro plan), not on the user's computer. Make one for this once, and keep it:

```
cool create video-render --visibility private
cool exec video-render 'sudo apt-get update && sudo apt-get install -y ffmpeg unzip libnss3 libatk-bridge2.0-0t64 libcups2t64 libxkbcommon0 libxcomposite1 libxdamage1 libxrandr2 libgbm1 libasound2t64 libpango-1.0-0'
cool exec video-render 'V=$(curl -fsSL https://googlechromelabs.github.io/chrome-for-testing/LATEST_RELEASE_STABLE) && curl -fsSL -o /tmp/chrome.zip https://storage.googleapis.com/chrome-for-testing-public/$V/linux64/chrome-headless-shell-linux64.zip && mkdir -p ~/.cache/puppeteer && unzip -qo /tmp/chrome.zip -d ~/.cache/puppeteer'
```

Then for each video:

```
cool files upload video-render ./<name> /home/runtime/render
cool exec video-render 'node render/<name>/tools/export.mjs <name>.mp4'
cool files download video-render /home/runtime/<name>.mp4 ./<name>.mp4
```
