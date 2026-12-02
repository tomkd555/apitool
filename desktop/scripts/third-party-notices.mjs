// Writes THIRD-PARTY-NOTICES.txt to stdout: the licence text of every package reachable from the
// ones the app bundles into its renderer or ships in its main process.
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

// Every npm package the app's own code imports at run time. Add a package here when the app starts using it.
const bundledPackages = [
  'react',
  'react-dom',
  'yaml',
  '@takeyaqa/pict-wasm',
  '@base-ui/react',
  'class-variance-authority',
  'clsx',
  'tailwind-merge',
  'lucide-react',
  'tailwindcss',
  'tw-animate-css'
]
// Packages of which the app bundles one stylesheet: their own notice is recorded, and their dependencies stay out of the build.
const stylesheetPackages = ['shadcn']

const projectRoot = process.cwd()
const productName = JSON.parse(readFileSync(join(projectRoot, 'package.json'), 'utf8')).productName
const noticesByPackageId = new Map() // "name@version" -> { name, version, license, text }

/** The folder Node would resolve `packageName` to from `fromDir`: the nearest node_modules that holds it, up to the project root. */
function findPackageDir(packageName, fromDir) {
  let searchDir = fromDir
  for (;;) {
    const candidate = join(searchDir, 'node_modules', packageName)
    if (existsSync(join(candidate, 'package.json'))) return candidate
    if (searchDir === projectRoot) return null
    searchDir = join(searchDir, '..')
  }
}

/** Records the notice of `packageName` and, unless `withDependencies` is false, of every package it depends on. */
function collectNotices(packageName, fromDir, withDependencies = true) {
  const packageDir = findPackageDir(packageName, fromDir)
  if (!packageDir) throw new Error(`missing ${packageName} from ${fromDir}`)
  const manifest = JSON.parse(readFileSync(join(packageDir, 'package.json'), 'utf8'))
  const packageId = `${manifest.name}@${manifest.version}`
  if (noticesByPackageId.has(packageId)) return
  const licenceFile = readdirSync(packageDir).find((fileName) => /^(licen[cs]e|copying)(\.|$)/i.test(fileName))
  noticesByPackageId.set(packageId, {
    name: manifest.name,
    version: manifest.version,
    license: manifest.license ?? '?',
    text: licenceFile ? readFileSync(join(packageDir, licenceFile), 'utf8').trim() : null
  })
  if (!withDependencies) return
  for (const dependency of Object.keys(manifest.dependencies ?? {})) collectNotices(dependency, packageDir)
}
for (const packageName of bundledPackages) collectNotices(packageName, projectRoot)
for (const packageName of stylesheetPackages) collectNotices(packageName, projectRoot, false)

const notices = [...noticesByPackageId.values()].sort((a, b) => a.name.localeCompare(b.name))
const RULE = '='.repeat(72)
const lines = [
  'Third-party notices',
  '',
  `${productName} bundles the npm packages below. Each is used under its own licence, reproduced here.`,
  'Electron, Chromium and Node.js ship with their own notices, which electron-builder places next to the exe as LICENSE.electron.txt and LICENSES.chromium.html.',
  ''
]
for (const notice of notices) {
  lines.push(RULE, `${notice.name} ${notice.version} (${notice.license})`, RULE, '', notice.text ?? `(no licence file in the package; licence field: ${notice.license})`, '')
}
process.stdout.write(lines.join('\n') + '\n')

const licences = [...new Set(notices.map((notice) => notice.license))].join(', ')
const namesWithoutText = notices.filter((notice) => !notice.text).map((notice) => notice.name).join(', ') || 'none'
console.error(`${notices.length} packages; licences: ${licences}; without text: ${namesWithoutText}`)
