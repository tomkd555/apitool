// Scenario tests: the built app launched with Playwright's Electron driver, its window hidden.
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { _electron as electron, expect, test } from '@playwright/test'
import type { ElectronApplication, Page } from '@playwright/test'

const mainEntry = join(__dirname, '..', '..', 'out', 'main', 'index.js')
const fixture = join(__dirname, '..', '..', '..', 'tests', 'fixtures', 'specs', 'users.create.yaml')
// Set to the exe under dist-test/win-unpacked to run the same tests on the packaged test build.
const packagedExecutable = process.env.E2E_EXECUTABLE

let userDataDir: string
let outputDir: string
let app: ElectronApplication
let page: Page

async function launch(): Promise<void> {
  // The window is Japanese on every machine whatever the system language is.
  const args = ['--lang=ja', `--user-data-dir=${userDataDir}`]
  app = await electron.launch({
    ...(packagedExecutable ? { executablePath: packagedExecutable, args } : { args: [mainEntry, ...args] }),
    env: { ...process.env, E2E_HIDE_WINDOW: '1' }
  })
  page = await app.firstWindow()
  await page.waitForLoadState('load')
}

// Playwright cannot press a button of a file dialog, which Windows draws. The test replaces the
// dialog method in the main process.
async function answerOpenDialog(path: string): Promise<void> {
  await app.evaluate(({ dialog }, answer) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [answer] })
  }, path)
}

// The window asks about unsaved changes in its own dialog, so the test presses its second
// button (do not save) when the dialog appears and waits for the process to end.
async function closeApp(): Promise<void> {
  const ended = app.waitForEvent('close')
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.close())
  await page
    .locator('[data-confirm="close"] button')
    .nth(1)
    .dispatchEvent('click', undefined, { timeout: 2000 })
    .catch(() => undefined)
  await ended
}

const endpointField = () => page.getByLabel('endpoint', { exact: true })
const statusBar = () => page.locator('[data-region="status-bar"]')
const commandArea = () => page.locator('[data-region="command-area"]')
const fileView = () => page.locator('[data-region="file-view"]')

test.beforeEach(async () => {
  userDataDir = mkdtempSync(join(tmpdir(), 'app-e2e-'))
  outputDir = mkdtempSync(join(tmpdir(), 'app-e2e-out-'))
  await launch()
})

test.afterEach(async () => {
  await closeApp()
  rmSync(userDataDir, { recursive: true, force: true })
  rmSync(outputDir, { recursive: true, force: true })
})

test.describe('main window', () => {
  test('loads the page from app://renderer/index.html', async () => {
    expect(page.url()).toBe('app://renderer/index.html')
    await expect(page).toHaveTitle('無題 - apitool')
  })

  test('shows the save prompt for a changed form and stays open when it is cancelled', async () => {
    await endpointField().fill('あああ')
    await expect(page.getByRole('region', { name: 'YAML' })).toContainText('endpoint: あああ')

    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].close())

    await expect(page.getByText('このファイルの変更内容を保存しますか?')).toBeVisible()
    await page.getByRole('button', { name: 'キャンセル' }).click()

    await expect(page.getByText('このファイルの変更内容を保存しますか?')).toBeHidden()
    expect(await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length)).toBe(1)
  })
})

test.describe('generate', () => {
  test('writes the documents and the TypeScript code of an opened and edited spec', async () => {
    await answerOpenDialog(fixture)
    await page.locator('[data-file-tab]').click()
    await fileView().locator('[data-command="open"]').click()

    await expect(endpointField()).toHaveValue('users.create')
    await expect(page.getByRole('region', { name: 'YAML' })).toContainText('endpoint: users.create')

    await endpointField().fill('users.signup')
    await commandArea().locator('[data-command="app-01"]').click()

    const dialog = page.getByRole('dialog')
    await dialog.getByRole('checkbox', { name: 'TypeScript' }).click()
    await answerOpenDialog(outputDir)
    await dialog.getByRole('button', { name: '参照' }).click()
    await expect(dialog.getByLabel('出力先フォルダー')).toHaveValue(outputDir)
    await dialog.getByRole('button', { name: '生成', exact: true }).click()

    await expect(dialog.getByText('生成しました')).toBeVisible()
    const written = [
      'docs/openapi.yaml',
      'docs/api-spec.md',
      'typescript/users.signup.validator.ts',
      'typescript/users.signup.patterns.json'
    ]
    for (const file of written) {
      // The list shows each file with the output folder in front.
      await expect(dialog.locator('li', { hasText: file })).toBeVisible()
      expect(existsSync(join(outputDir, file)), file).toBe(true)
    }
    const testFiles = readdirSync(join(outputDir, 'typescript')).filter((name) => /test|spec/.test(name))
    expect(testFiles.length).toBeGreaterThan(0)
    expect(readFileSync(join(outputDir, 'docs', 'openapi.yaml'), 'utf-8')).toContain('operationId: users.signup')
  })

  test('shows a message under endpoint and no dialog for a blank document', async () => {
    await commandArea().locator('[data-command="app-01"]').click()

    await expect(endpointField()).toHaveAttribute('aria-invalid', 'true')
    await expect(endpointField()).toBeFocused()
    await expect(page.getByRole('dialog')).toHaveCount(0)
    // The count item returns when the result message, shown for 5 seconds, ends.
    await expect(statusBar()).toHaveText(/エラー\s*[1-9]\d*/, { timeout: 15000 })
  })
})

test.describe('form', () => {
  test('puts the focus in the item name of a row added under a new location', async () => {
    await page.getByRole('combobox', { name: '場所を追加' }).click()
    await page.getByRole('option', { name: 'body' }).click()
    await page.getByRole('button', { name: '項目を追加' }).click()

    await expect(page.getByRole('textbox', { name: '項目名' })).toBeFocused()
  })

  test('enables copy on the ribbon once the text of endpoint is selected', async () => {
    await endpointField().fill('あああ')
    const copy = commandArea().locator('[data-command="copy"]')
    await expect(copy).toHaveAttribute('aria-disabled', 'true')

    await endpointField().press('Control+a')

    await expect(copy).not.toHaveAttribute('aria-disabled', /.*/)
  })
})

test.describe('language', () => {
  test('switches to English at once, keeps it after a restart and refuses an unknown value', async () => {
    await page.locator('[data-file-tab]').click()
    await fileView().getByRole('button', { name: 'オプション' }).click()
    await page.getByRole('combobox', { name: '表示言語' }).click()
    await page.getByRole('option', { name: 'English' }).click()

    await expect(page.getByRole('tab', { name: 'Home' })).toBeVisible()
    await expect(fileView()).toBeVisible()
    await expect(page.locator('[data-file-page="app-03"]')).toBeVisible()

    await closeApp()
    await launch()

    await expect(page.getByRole('tab', { name: 'Home' })).toBeVisible()
    const accepted = await page.evaluate(() => (window as unknown as { api: { setLanguage: (value: string) => Promise<boolean> } }).api.setLanguage('xx'))
    expect(accepted).toBe(false)
  })
})
