import { mkdirSync, copyFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = dirname(dirname(fileURLToPath(import.meta.url)))
const vendor = join(root, 'src', 'renderer', 'vendor')
mkdirSync(vendor, { recursive: true })

const files = [
  [join(root, 'node_modules', 'xterm', 'lib', 'xterm.js'), 'xterm.js'],
  [join(root, 'node_modules', 'xterm', 'css', 'xterm.css'), 'xterm.css'],
  [join(root, 'node_modules', '@xterm', 'addon-fit', 'lib', 'addon-fit.js'), 'addon-fit.js'],
]

for (const [src, dest] of files) {
  copyFileSync(src, join(vendor, dest))
  console.log('vendor: ' + dest)
}
