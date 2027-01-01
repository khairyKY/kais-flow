// Run in app/: the iPhone widgets' asset catalog, made from the Android widgets' own resources (colours by day
// and night, garden art; the icons are SF Symbols), so the two phones can't drift apart.   node ios-widget-assets.mjs <out.xcassets>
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
const day = Object.fromEntries(Object.entries(colors('values')).filter(([n]) => /^kfw_(terra|on_terra|sage|blk_[a-z]+)$/.test(n))) // the rest is the system's
const dark = colors('values-night')
const rgba = (argb) => {
  const [a, r, g, b] = argb.match(/../g).map((x) => parseInt(x, 16))
  return { 'color-space': 'srgb', components: { red: `${r}`, green: `${g}`, blue: `${b}`, alpha: (a / 255).toFixed(3) } }
}
for (const [name, c] of Object.entries(day))
  put(`${name}.colorset`, { colors: [{ idiom: 'universal', color: rgba(c) }, { idiom: 'universal', appearances: night, color: rgba(dark[name] ?? c) }] })

const art = fs.readdirSync(`${res}/drawable-nodpi`).filter((x) => /^kfw_art_(vine|wisteria|daisy|cherry|clover)_\w+\.webp$/.test(x))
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
if (Object.keys(day).length !== 19 || art.length < 8) throw new Error(`the Android widget resources moved: ${Object.keys(day).length} colours, ${art.length} pictures`)
console.log(`widget assets: ${Object.keys(day).length} colours, ${art.length} pictures`)
