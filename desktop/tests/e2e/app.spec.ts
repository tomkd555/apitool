// Scenario tests: the built app launched with Playwright's Electron driver, its window hidden.
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { _electron as electron, expect, test } from '@playwright/test'
import type { ElectronApplication, Locator, Page } from '@playwright/test'

const mainEntry = join(__dirname, '..', '..', 'out', 'main', 'index.js')
const fixture = join(__dirname, '..', '..', '..', 'tests', 'fixtures', 'specs', 'users.create.yaml')
// Set to the exe under dist-test/win-unpacked to run the same tests on the packaged test build.
const packagedExecutable = process.env.E2E_EXECUTABLE
// Set to 1 to watch a run: the window shows, and each test waits before it closes the window.
const shown = process.env.E2E_SHOW_WINDOW === '1'

let userDataDir: string
let outputDir: string
let app: ElectronApplication
let page: Page

async function launch(): Promise<void> {
  // The window is Japanese on every machine whatever the system language is.
  const args = ['--lang=ja', `--user-data-dir=${userDataDir}`]
  app = await electron.launch({
    ...(packagedExecutable ? { executablePath: packagedExecutable, args } : { args: [mainEntry, ...args] }),
    env: { ...process.env, E2E_HIDE_WINDOW: shown ? '0' : '1' }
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
const pathField = () => page.getByLabel('path', { exact: true })
const statusBar = () => page.locator('[data-region="status-bar"]')
const commandArea = () => page.locator('[data-region="command-area"]')
const fileView = () => page.locator('[data-region="file-view"]')
const yamlPane = () => page.getByRole('region', { name: 'YAML' })
const category = (name: string) => page.getByRole('tab', { name: new RegExp(`^${name}`) })
const body = () => page.getByRole('region', { name: 'リクエストボディ' })

async function openFixture(): Promise<void> {
  await answerOpenDialog(fixture)
  await page.locator('[data-file-tab]').click()
  await fileView().locator('[data-command="open"]').click()
  await expect(endpointField()).toHaveValue('users.create')
}

/** Adds an item under the body and returns the body, where the fields of its one row are. */
async function addBodyItem(): Promise<Locator> {
  await category('インプット').click()
  await body().getByRole('button', { name: '項目を追加' }).click()
  return body()
}

async function chooseType(row: Locator, type: string): Promise<void> {
  await row.getByRole('combobox', { name: 'データ型' }).click()
  await page.getByRole('option', { name: type, exact: true }).click()
}

test.beforeEach(async () => {
  userDataDir = mkdtempSync(join(tmpdir(), 'app-e2e-'))
  outputDir = mkdtempSync(join(tmpdir(), 'app-e2e-out-'))
  await launch()
})

test.afterEach(async () => {
  if (shown) await page.waitForTimeout(1500)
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
    await expect(yamlPane()).toContainText('endpoint: あああ')

    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].close())

    await expect(page.getByText('変更内容を保存しますか?')).toBeVisible()
    await page.getByRole('button', { name: 'キャンセル' }).click()

    await expect(page.getByText('変更内容を保存しますか?')).toBeHidden()
    expect(await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length)).toBe(1)
  })

  test('enables copy on the ribbon once the text of endpoint is selected', async () => {
    await endpointField().fill('あああ')
    const copy = commandArea().locator('[data-command="copy"]')
    await expect(copy).toHaveAttribute('aria-disabled', 'true')

    await endpointField().press('Control+a')

    await expect(copy).not.toHaveAttribute('aria-disabled', /.*/)
  })
})

test.describe('categories', () => {
  test('shows the basic fields at start', async () => {
    await expect(category('基本情報')).toHaveAttribute('aria-selected', 'true')
    await expect(endpointField()).toBeVisible()
  })

  test('shows the input category in place of the basic fields once it is chosen', async () => {
    await category('インプット').click()

    await expect(body()).toBeVisible()
    await expect(endpointField()).toBeHidden()
  })

  test('shows the count of items beside the input category', async () => {
    await openFixture()

    await expect(category('インプット')).toHaveText(/インプット\s*4/)
  })

  test('returns to the basic fields when a file is opened', async () => {
    await category('レスポンス').click()

    await openFixture()

    await expect(category('基本情報')).toHaveAttribute('aria-selected', 'true')
  })
})

test.describe('messages', () => {
  test('shows no message for an empty endpoint that took the focus and lost it', async () => {
    await endpointField().focus()
    await pathField().focus()

    await expect(endpointField()).toHaveAttribute('aria-invalid', 'false')
    await expect(statusBar()).toHaveText(/エラー: 0/)
  })

  test('shows a message under endpoint once a value outside its format is typed and left', async () => {
    await endpointField().fill('ABC')
    await pathField().focus()

    await expect(endpointField()).toHaveAttribute('aria-invalid', 'true')
  })

  test('removes the message under endpoint once its value is cleared and left', async () => {
    await endpointField().fill('ABC')
    await pathField().focus()
    await endpointField().fill('')
    await pathField().focus()

    await expect(endpointField()).toHaveAttribute('aria-invalid', 'false')
  })

  test('shows no message in an item row just added', async () => {
    const row = await addBodyItem()
    await row.getByRole('textbox', { name: '論理名' }).fill('あああ')
    await row.getByRole('textbox', { name: '物理名' }).focus()

    await expect(row.locator('[aria-invalid="true"]')).toHaveCount(0)
    await expect(statusBar()).toHaveText(/エラー: 0/)
  })

  test('moves to the category and the field of the first message when generate runs', async () => {
    await openFixture()
    await category('インプット').click()
    await body().getByRole('textbox', { name: '物理名' }).first().fill('a.b')
    await category('基本情報').click()

    await commandArea().locator('[data-command="app-01"]').click()

    await expect(category('インプット')).toHaveAttribute('aria-selected', 'true')
    await expect(page.locator('[data-category="input"] :focus')).toHaveCount(1)
  })
})

test.describe('input', () => {
  test('puts the focus in the logical name of an item row just added', async () => {
    const row = await addBodyItem()

    await expect(row.getByRole('textbox', { name: '論理名' })).toBeFocused()
  })

  test('writes the logical name, the physical name and the date format of one item row', async () => {
    const row = await addBodyItem()
    await row.getByRole('textbox', { name: '論理名' }).fill('あああ')
    await row.getByRole('textbox', { name: '物理名' }).fill('abc')
    await chooseType(row, 'date')

    await expect(yamlPane()).toContainText('abc:')
    await expect(yamlPane()).toContainText('title: あああ')
    await expect(yamlPane()).toContainText('format: date')
  })

  test('offers the data types', async () => {
    const row = await addBodyItem()
    await row.getByRole('combobox', { name: 'データ型' }).click()

    await expect(page.getByRole('option')).toHaveText([
      '選択してください',
      'integer',
      'decimal',
      'string',
      'date',
      'datetime',
      'boolean',
      'uuid',
      'array',
      'object',
      'any',
      '$ref',
      'allOf',
      'anyOf',
      'oneOf',
      'not'
    ])
  })

  test('writes the range from 0 to 999 for an integer of 3 digits', async () => {
    const row = await addBodyItem()
    await chooseType(row, 'integer')
    await row.getByRole('textbox', { name: '整数部の桁数' }).fill('3')

    await expect(row.getByRole('textbox', { name: '最小値' })).toHaveValue('0')
    await expect(row.getByRole('textbox', { name: '最大値' })).toHaveValue('999')
    await expect(yamlPane()).toContainText('minimum: 0')
    await expect(yamlPane()).toContainText('maximum: 999')
  })

  test('writes the range to 99999.99 and multipleOf 0.01 for a decimal of 5 and 2 digits', async () => {
    const row = await addBodyItem()
    await chooseType(row, 'decimal')
    await row.getByRole('textbox', { name: '整数部の桁数' }).fill('5')
    await row.getByRole('textbox', { name: '小数点以下の桁数' }).fill('2')

    await expect(yamlPane()).toContainText('type: number')
    await expect(yamlPane()).toContainText('minimum: 0')
    await expect(yamlPane()).toContainText('maximum: 99999.99')
    await expect(yamlPane()).toContainText('multipleOf: 0.01')
  })

  test('keeps a range typed after the digits', async () => {
    const row = await addBodyItem()
    await chooseType(row, 'integer')
    await row.getByRole('textbox', { name: '整数部の桁数' }).fill('3')
    await row.getByRole('textbox', { name: '最大値' }).fill('120')

    await expect(yamlPane()).toContainText('maximum: 120')
    await expect(row.getByRole('textbox', { name: '整数部の桁数' })).toHaveValue('3')
  })

  test('writes minLength and maxLength for the digits of a string', async () => {
    const row = await addBodyItem()
    await chooseType(row, 'string')
    await row.getByRole('textbox', { name: '最小文字数' }).fill('1')
    await row.getByRole('textbox', { name: '最大文字数' }).fill('50')

    await expect(yamlPane()).toContainText('minLength: 1')
    await expect(yamlPane()).toContainText('maxLength: 50')
  })

  test('writes required false once the required box of an item is unticked', async () => {
    const row = await addBodyItem()
    await row.getByRole('checkbox', { name: '必須' }).click()

    await expect(yamlPane()).toContainText('required: false')
  })

  test('writes a property of an object with its logical name', async () => {
    const row = await addBodyItem()
    await row.getByRole('textbox', { name: '物理名' }).fill('abc')
    await chooseType(row, 'object')
    await row.getByRole('button', { name: 'プロパティを追加' }).click()
    await row.getByRole('textbox', { name: '論理名' }).nth(1).fill('あああ')
    await row.getByRole('textbox', { name: '物理名' }).nth(1).fill('def')
    await row.getByRole('combobox', { name: 'データ型' }).nth(1).click()
    await page.getByRole('option', { name: 'boolean', exact: true }).click()

    await expect(yamlPane()).toContainText('properties:')
    await expect(yamlPane()).toContainText('def:')
    await expect(yamlPane()).toContainText('title: あああ')
  })

  test('writes the description, the format and nullable set in the detail of a string', async () => {
    const row = await addBodyItem()
    await row.getByRole('textbox', { name: '物理名' }).fill('abc')
    await chooseType(row, 'string')
    await row.getByRole('button', { name: '詳細' }).click()
    await row.getByRole('textbox', { name: 'description', exact: true }).fill('あああ')
    await row.getByRole('textbox', { name: 'format', exact: true }).fill('email')
    await row.getByRole('checkbox', { name: 'nullable' }).click()

    await expect(yamlPane()).toContainText('description: あああ')
    await expect(yamlPane()).toContainText('format: email')
    await expect(yamlPane()).toContainText('nullable: true')
  })

  test('writes the schema of the other properties of an object', async () => {
    const row = await addBodyItem()
    await row.getByRole('textbox', { name: '物理名' }).fill('abc')
    await chooseType(row, 'object')
    await row.getByRole('button', { name: '詳細' }).click()
    await row.getByRole('combobox', { name: 'additionalProperties' }).click()
    await page.getByRole('option', { name: 'schema', exact: true }).click()
    await row.getByRole('combobox', { name: 'データ型' }).nth(1).click()
    await page.getByRole('option', { name: 'integer', exact: true }).click()

    await expect(yamlPane()).toContainText('additionalProperties:')
    await expect(yamlPane()).toContainText('type: integer')
  })

  test('takes the body out of the file once its last item is removed', async () => {
    const row = await addBodyItem()
    await expect(yamlPane()).toContainText('body:')

    await row.getByRole('button', { name: /を削除$/ }).click()

    await expect(yamlPane()).not.toContainText('input:')
    await expect(body()).toContainText('項目がありません。')
  })
})

test.describe('rules', () => {
  test('shows the condition row and both item lists of a rule just added', async () => {
    await category('バリデーション').click()
    await page.getByRole('button', { name: '条件を追加' }).click()

    await expect(page.getByRole('combobox', { name: '対象項目' })).toBeVisible()
    await expect(page.getByRole('group', { name: '必須項目' })).toContainText('任意項目がありません。')
    await expect(page.getByRole('group', { name: '禁止項目' })).toContainText('任意項目がありません。')
  })

  test('lists an optional item with its logical name under both item lists', async () => {
    const row = await addBodyItem()
    await row.getByRole('textbox', { name: '論理名' }).fill('あああ')
    await row.getByRole('textbox', { name: '物理名' }).fill('abc')
    await row.getByRole('checkbox', { name: '必須' }).click()
    await category('バリデーション').click()
    await page.getByRole('button', { name: '条件を追加' }).click()

    await expect(page.getByRole('group', { name: '必須項目' }).getByRole('checkbox', { name: 'あああ (abc)' })).toBeVisible()
    await expect(page.getByRole('group', { name: '禁止項目' }).getByRole('checkbox', { name: 'あああ (abc)' })).toBeVisible()
  })

  test('writes the item ticked under the required items of a rule', async () => {
    await openFixture()
    await category('バリデーション').click()
    await page.getByRole('button', { name: '条件を追加' }).click()
    const added = page.locator('[data-category="rules"] li').last()
    await added.getByRole('group', { name: '必須項目' }).getByRole('checkbox', { name: 'coupon' }).click()

    await expect(yamlPane()).toContainText('require: - coupon')
  })
})

test.describe('output', () => {
  test('writes the status code and the data type of the accepted response', async () => {
    await category('レスポンス').click()
    const output = page.locator('[data-category="output"]')
    await output.getByRole('textbox', { name: 'ステータスコード' }).first().fill('201')
    await output.getByRole('combobox', { name: 'データ型' }).first().click()
    await page.getByRole('option', { name: 'object', exact: true }).click()

    await expect(yamlPane()).toContainText('status: 201')
    await expect(yamlPane()).toContainText('type: object')
  })

  test('writes a response added beside the accepted and the rejected one under its name', async () => {
    await category('レスポンス').click()
    const output = page.locator('[data-category="output"]')
    await output.getByRole('button', { name: 'レスポンスを追加' }).click()
    await output.getByRole('textbox', { name: '物理名' }).fill('not_found')
    await output.getByRole('textbox', { name: 'ステータスコード' }).nth(2).fill('404')
    await output.getByRole('combobox', { name: 'データ型' }).nth(2).click()
    await page.getByRole('option', { name: 'boolean', exact: true }).click()

    await expect(yamlPane()).toContainText('not_found:')
    await expect(yamlPane()).toContainText('status: 404')
    await expect(yamlPane()).toContainText('type: boolean')
  })

  test('writes a header and the content type of the accepted response', async () => {
    await category('レスポンス').click()
    const output = page.locator('[data-category="output"]')
    await output.getByRole('button', { name: '行を追加' }).first().click()
    await output.getByRole('textbox', { name: '物理名' }).fill('X-Count')
    await output.getByRole('combobox', { name: 'データ型' }).first().click()
    await page.getByRole('option', { name: 'integer', exact: true }).click()
    await output.getByRole('textbox', { name: 'contentType' }).first().fill('application/problem+json')

    await expect(yamlPane()).toContainText('contentType: application/problem+json')
    await expect(yamlPane()).toContainText('headers:')
    await expect(yamlPane()).toContainText('X-Count:')
    await expect(yamlPane()).toContainText('type: integer')
  })

  test('adds a header row on one click right after a field that shows an error text', async () => {
    await category('レスポンス').click()
    const output = page.locator('[data-category="output"]')
    await output.getByRole('textbox', { name: 'contentType' }).first().fill('application/problem+json')
    await output.getByRole('button', { name: '行を追加' }).first().click()

    await expect(output.getByRole('textbox', { name: '物理名' })).toBeVisible()
    await expect(output.getByRole('alert').first()).toBeVisible()
  })

  test('writes no schema for a response whose data type stays unselected', async () => {
    await category('レスポンス').click()
    const output = page.locator('[data-category="output"]')
    await output.getByRole('textbox', { name: 'ステータスコード' }).first().fill('204')

    await expect(yamlPane()).toContainText('status: 204')
    await expect(yamlPane()).not.toContainText('schema:')
  })
})

test.describe('generate', () => {
  test('writes the documents and the TypeScript code of an opened and edited spec', async () => {
    await openFixture()
    await expect(yamlPane()).toContainText('endpoint: users.create')

    await endpointField().fill('users.signup')
    await commandArea().locator('[data-command="app-01"]').click()

    const dialog = page.getByRole('dialog')
    await dialog.getByRole('checkbox', { name: 'TypeScript' }).click()
    await answerOpenDialog(outputDir)
    await dialog.getByRole('button', { name: '参照...' }).click()
    await expect(dialog.getByLabel('出力先フォルダー')).toHaveValue(outputDir)
    await dialog.getByRole('button', { name: 'コード生成', exact: true }).click()

    await expect(dialog.getByText('生成が完了しました')).toBeVisible()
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

  test('writes the handler of the chosen platform in the chosen language of the basic category', async () => {
    await openFixture()
    await endpointField().fill('users.signup')
    await page.getByRole('combobox', { name: '言語', exact: true }).click()
    await page.getByRole('option', { name: 'TypeScript', exact: true }).click()
    await page.getByRole('combobox', { name: 'プラットフォーム', exact: true }).click()
    await page.getByRole('option', { name: 'AWS Lambda', exact: true }).click()
    await expect(yamlPane()).toContainText('language: typescript')
    await expect(yamlPane()).toContainText('platform: aws-lambda')

    await commandArea().locator('[data-command="app-01"]').click()
    const dialog = page.getByRole('dialog')
    await expect(dialog.getByRole('checkbox', { name: 'TypeScript' })).toBeChecked()
    await answerOpenDialog(outputDir)
    await dialog.getByRole('button', { name: '参照...' }).click()
    await dialog.getByRole('button', { name: 'コード生成', exact: true }).click()

    await expect(dialog.getByText('生成が完了しました')).toBeVisible()
    const handler = 'typescript/users.signup.aws-lambda.ts'
    await expect(dialog.locator('li', { hasText: handler })).toBeVisible()
    expect(existsSync(join(outputDir, handler)), handler).toBe(true)
  })

  test('writes the logical name of an item into the generated documents', async () => {
    await openFixture()
    await category('インプット').click()
    await body().getByRole('textbox', { name: '論理名' }).first().fill('あああ')
    await commandArea().locator('[data-command="app-01"]').click()

    const dialog = page.getByRole('dialog')
    await dialog.getByRole('checkbox', { name: 'TypeScript' }).click()
    await answerOpenDialog(outputDir)
    await dialog.getByRole('button', { name: '参照...' }).click()
    await dialog.getByRole('button', { name: 'コード生成', exact: true }).click()
    await expect(dialog.getByText('生成が完了しました')).toBeVisible()

    expect(readFileSync(join(outputDir, 'docs', 'openapi.yaml'), 'utf-8')).toContain('title: あああ')
    expect(readFileSync(join(outputDir, 'docs', 'api-spec.md'), 'utf-8')).toContain('| `あああ` |')
  })

  test('shows a message under endpoint and no dialog for a blank document', async () => {
    await commandArea().locator('[data-command="app-01"]').click()

    await expect(endpointField()).toHaveAttribute('aria-invalid', 'true')
    await expect(endpointField()).toBeFocused()
    await expect(page.getByRole('dialog')).toHaveCount(0)
    // The count item returns when the result message, shown for 5 seconds, ends.
    await expect(statusBar()).toHaveText(/エラー: [1-9]\d*/, { timeout: 15000 })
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

test.describe('basic', () => {
  const basic = () => page.locator('[data-category="basic"]')

  test('writes the summary, a tag and the mark deprecated of the endpoint', async () => {
    await basic().getByRole('textbox', { name: 'summary', exact: true }).fill('あああ')
    await basic().getByRole('group', { name: 'tags' }).getByRole('button', { name: '値を追加' }).click()
    await basic().getByRole('textbox', { name: 'tags 1', exact: true }).fill('いいい')
    await basic().getByRole('checkbox', { name: 'deprecated' }).click()

    await expect(yamlPane()).toContainText('summary: あああ')
    await expect(yamlPane()).toContainText('- いいい')
    await expect(yamlPane()).toContainText('deprecated: true')
  })

  test('writes an API key scheme added under security', async () => {
    await basic().getByRole('button', { name: '行を追加' }).click()
    await basic().getByRole('textbox', { name: 'id', exact: true }).fill('key')
    await basic().getByRole('combobox', { name: 'type', exact: true }).click()
    await page.getByRole('option', { name: 'apiKey', exact: true }).click()
    await basic().getByRole('combobox', { name: 'in', exact: true }).click()
    await page.getByRole('option', { name: 'header', exact: true }).click()
    await basic().getByRole('textbox', { name: 'name', exact: true }).fill('X-Key')

    await expect(yamlPane()).toContainText('- id: key')
    await expect(yamlPane()).toContainText('type: apiKey')
    await expect(yamlPane()).toContainText('in: header')
    await expect(yamlPane()).toContainText('name: X-Key')
  })

  test('writes a flow of an OAuth 2.0 scheme with its token URL and a scope', async () => {
    await basic().getByRole('button', { name: '行を追加' }).click()
    await basic().getByRole('textbox', { name: 'id', exact: true }).fill('oauth')
    await basic().getByRole('combobox', { name: 'type', exact: true }).click()
    await page.getByRole('option', { name: 'oauth2', exact: true }).click()
    await basic().getByRole('checkbox', { name: 'password' }).click()
    await basic().getByRole('textbox', { name: 'tokenUrl', exact: true }).fill('https://a.example/t')
    await basic().getByRole('button', { name: '行を追加' }).nth(1).click()
    await basic().getByRole('textbox', { name: '物理名', exact: true }).fill('read')

    await expect(yamlPane()).toContainText('type: oauth2')
    await expect(yamlPane()).toContainText('password:')
    await expect(yamlPane()).toContainText('tokenUrl: https://a.example/t')
    await expect(yamlPane()).toContainText('read: ""')
  })

  test('writes the description of the accepted response', async () => {
    await category('レスポンス').click()
    const output = page.locator('[data-category="output"]')
    await output.getByRole('textbox', { name: 'description', exact: true }).first().fill('ううう')

    await expect(yamlPane()).toContainText('description: ううう')
  })
})

test.describe('request forms', () => {
  test('writes the style chosen in the detail of a query item of the type array', async () => {
    await category('インプット').click()
    const query = page.getByRole('region', { name: 'クエリパラメーター' })
    await query.getByRole('button', { name: '項目を追加' }).click()
    await query.getByRole('textbox', { name: '物理名' }).fill('ids')
    await chooseType(query, 'array')
    await query.getByRole('button', { name: '詳細' }).first().click()
    await query.getByRole('combobox', { name: 'style', exact: true }).click()
    await page.getByRole('option', { name: 'form', exact: true }).click()

    await expect(yamlPane()).toContainText('style: form')
  })

  test('writes the form of the request body chosen in the basic category', async () => {
    await page.getByRole('combobox', { name: 'requestContentType', exact: true }).click()
    await page.getByRole('option', { name: 'application/x-www-form-urlencoded', exact: true }).click()

    await expect(yamlPane()).toContainText('requestContentType: application/x-www-form-urlencoded')
  })
})

test.describe('definitions and composition', () => {
  test('writes a definition added in the input category and a $ref to it from a body item', async () => {
    await category('インプット').click()
    const definitions = page.getByRole('region', { name: 'definitions', exact: true })
    await definitions.getByRole('button', { name: '行を追加' }).click()
    await definitions.getByRole('textbox', { name: '物理名', exact: true }).fill('Abc')
    await chooseType(definitions, 'object')
    const row = await addBodyItem()
    await row.getByRole('textbox', { name: '物理名', exact: true }).fill('def')
    await chooseType(row, '$ref')
    await row.getByRole('combobox', { name: '$ref', exact: true }).click()
    await page.getByRole('option', { name: 'Abc', exact: true }).click()

    await expect(yamlPane()).toContainText('definitions:')
    await expect(yamlPane()).toContainText('Abc:')
    await expect(yamlPane()).toContainText('$ref: "#/definitions/Abc"')
  })

  test('shows the discriminator of a oneOf in an opened file with its members and mapping rows', async () => {
    await answerOpenDialog(join(__dirname, '..', '..', '..', 'tests', 'fixtures', 'specs', 'composition.forms.yaml'))
    await page.locator('[data-file-tab]').click()
    await fileView().locator('[data-command="open"]').click()
    await expect(endpointField()).toHaveValue('composition.forms')
    await category('インプット').click()
    const source = body().getByRole('listitem').nth(2)

    await expect(source.getByRole('combobox', { name: 'データ型', exact: true }).first()).toContainText('oneOf')
    await expect(source.getByText('oneOf[1]', { exact: true })).toBeVisible()
    await expect(source.getByRole('textbox', { name: 'propertyName', exact: true })).toHaveValue('kind')
    await expect(source.getByRole('textbox', { name: /^mapping \d$/ })).toHaveCount(3)
    await expect(source.getByRole('textbox', { name: 'mapping 2', exact: true })).toHaveValue('credit')
    await expect(source.getByRole('combobox', { name: 'mapping 3 $ref', exact: true })).toContainText('Bank')
    await expect(yamlPane()).toContainText('propertyName: kind')
  })

  test('writes a not row and a patternProperties row of body items', async () => {
    await category('インプット').click()
    await body().getByRole('button', { name: '項目を追加' }).click()
    await body().getByRole('button', { name: '項目を追加' }).click()
    const [first, second] = [body().getByRole('listitem').nth(0), body().getByRole('listitem').nth(1)]
    const choose = async (row: Locator, index: number, type: string): Promise<void> => {
      await row.getByRole('combobox', { name: 'データ型' }).nth(index).click()
      await page.getByRole('option', { name: type, exact: true }).click()
    }
    await first.getByRole('textbox', { name: '物理名', exact: true }).fill('abc')
    await choose(first, 0, 'not')
    await choose(first, 1, 'integer')
    await second.getByRole('textbox', { name: '物理名', exact: true }).fill('def')
    await choose(second, 0, 'object')
    await second.getByRole('button', { name: '行を追加' }).click()
    await second.getByRole('textbox', { name: '物理名', exact: true }).nth(1).fill('^x-')
    await choose(second, 1, 'string')

    await expect(yamlPane()).toContainText('not:')
    await expect(yamlPane()).toContainText('patternProperties:')
    await expect(yamlPane()).toContainText('^x-:')
  })
})
