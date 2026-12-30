// Run in app/: the iPhone widgets' asset catalog, made from the Android widgets' own resources (colours by day
// and night, line icons, garden art), so the two phones can't drift apart.   node ios-widget-assets.mjs <out.xcassets>
import fs from 'node:fs'
import path from 'node:path'
import { createRequire } from 'node:module'

const sharp = createRequire(path.resolve('package.json'))('sharp')
const out = process.argv[2]
const res = 'native/android/res'
const info = { info: { author: 'xcode', version: 1 } }
const put = (dir, json) => {
  fs.mkdirSync(path.join(out, dir), { recursive: true })
  fs.writeFileSync(path.join(out, dir, 'Contents.json'), JSON.stringify({ ...json, ...info }))
}
const night = [{ appearance: 'luminosity', value: 'dark' }]
fs.rmSync(out, { recursive: true, force: true })
put('', {})

const colors = (dir) => Object.fromEntries(['kfw_colors.xml', 'kfw_palette.xml'].flatMap((f) =>
  [...fs.readFileSync(`${res}/${dir}/${f}`, 'utf8').matchAll(/<color name="(\w+)">#([0-9A-Fa-f]{6,8})<\/color>/g)].map((m) => [m[1], m[2].padStart(8, 'F')])))
const day = colors('values')
const dark = colors('values-night')
const rgba = (argb) => {
  const [a, r, g, b] = argb.match(/../g).map((x) => parseInt(x, 16))
  return { 'color-space': 'srgb', components: { red: `${r}`, green: `${g}`, blue: `${b}`, alpha: (a / 255).toFixed(3) } }
}
for (const [name, c] of Object.entries(day))
  put(`${name}.colorset`, { colors: [{ idiom: 'universal', color: rgba(c) }, { idiom: 'universal', appearances: night, color: rgba(dark[name] ?? c) }] })

let icons = 0
for (const f of fs.readdirSync(`${res}/drawable`).filter((x) => /^kfw_ic_\w+\.xml$/.test(x))) {
  const xml = fs.readFileSync(`${res}/drawable/${f}`, 'utf8')
  if (!xml.includes('<vector')) continue // a layer-list or shape, drawn in code
  const at = (tag, k) => tag.match(new RegExp(`android:${k}="([^"]*)"`))?.[1]
  const paths = [...xml.matchAll(/<path[^>]*>/g)].map(([p]) => `<path d="${at(p, 'pathData')}" fill="none" stroke="#000" stroke-width="${at(p, 'strokeWidth')}" stroke-linecap="round" stroke-linejoin="round"/>`)
  const name = f.slice(0, -4)
  put(`${name}.imageset`, { images: [{ idiom: 'universal', filename: 'i.svg' }], properties: { 'preserves-vector-representation': true, 'template-rendering-intent': 'template' } })
  fs.writeFileSync(path.join(out, `${name}.imageset`, 'i.svg'), `<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 ${at(xml, 'viewportWidth')} ${at(xml, 'viewportHeight')}">${paths.join('')}</svg>`)
  icons++
}

const art = fs.readdirSync(`${res}/drawable-nodpi`).filter((x) => /^kfw_(art_\w+\.webp|tape\.png)$/.test(x))
for (const f of art) {
  const name = f.replace(/\.\w+$/, '')
  const dir = `${name}.imageset`
  const nightFile = `${res}/drawable-night-nodpi/${f}`
  const images = [{ idiom: 'universal', filename: 'a.png' }]
  if (fs.existsSync(nightFile)) images.push({ idiom: 'universal', appearances: night, filename: 'n.png' })
  put(dir, { images })
  await sharp(`${res}/drawable-nodpi/${f}`).png().toFile(path.join(out, dir, 'a.png'))
  if (images[1]) await sharp(nightFile).png().toFile(path.join(out, dir, 'n.png'))
}
if (Object.keys(day).length < 60 || icons < 10 || art.length < 15) throw new Error(`the Android widget resources moved: ${Object.keys(day).length} colours, ${icons} icons, ${art.length} pictures`)
console.log(`widget assets: ${Object.keys(day).length} colours, ${icons} icons, ${art.length} pictures`)
