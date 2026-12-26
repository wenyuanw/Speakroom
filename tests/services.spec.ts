import { test, expect, type Page } from '@playwright/test'
import { createServer } from 'node:http'
import { readFileSync } from 'node:fs'

test.beforeEach(async ({ page, request }) => {
  expect((await request.get('/api/services')).headers()['x-speakroom-test']).toBe('1')
  page.on('pageerror', (error) => {
    throw error
  })
})

const action = (page: Page, name: string) => page.getByRole('button', { name, exact: true })

function responseAudio() {
  const pcm = readFileSync('app/voice-check.pcm')
  const wav = Buffer.alloc(44)
  wav.write('RIFF')
  wav.writeUInt32LE(pcm.length + 36, 4)
  wav.write('WAVEfmt ', 8)
  wav.writeUInt32LE(16, 16)
  wav.writeUInt16LE(1, 20)
  wav.writeUInt16LE(1, 22)
  wav.writeUInt32LE(16000, 24)
  wav.writeUInt32LE(32000, 28)
  wav.writeUInt16LE(2, 32)
  wav.writeUInt16LE(16, 34)
  wav.write('data', 36)
  wav.writeUInt32LE(pcm.length, 40)
  return Buffer.concat([wav, pcm])
}

const plan = `TITLE: 公交问路
LEARNER: 乘客
ROLE: 司机
ART: commute
SETTING: You are the bus driver. The guest is trying to get to the museum.
STEP1: 问车是否到博物馆 | Ask whether the bus goes to the museum
STEP2: 确认车费 | Find out the fare
STEP3: 询问下车地点 | Ask about the right stop`
const opening = `MILO: Where are you going?
ZH: 你去哪儿？
LEARNER: Does this bus go to the museum?
CN: 这辆车到博物馆吗？
ALT: I'm going to the museum.
ALTZH: 我要去博物馆。`
const reply = `EN: Yes, it does! Do you have a travel card?
ZH: 到的！你有交通卡吗？
HINT: No, how much is the fare?
CN: 没有，车费是多少？
GOALS: Y N N
BETTER: -
NOTE: go to 是询问路线时的实用短语。`

test('configure three routes, check, generate, practice, then revoke a shared temporary credential', async ({
  page,
  request,
}) => {
  const sample = responseAudio()
  const secret = 'fixture-session-only'
  const uploadPaths: string[] = []
  const modelIDs: string[] = []
  const server = createServer(async (req, res) => {
    if (req.headers.authorization !== 'Bearer ' + secret) {
      res.writeHead(401)
      res.end()
      return
    }
    const parts: Buffer[] = []
    for await (const chunk of req) parts.push(chunk)
    const body = Buffer.concat(parts)
    const path = req.url ?? ''
    uploadPaths.push(path)
    if (path === '/v1/audio/transcriptions') {
      if (!body.includes('RIFF') || !body.includes('fixture-listen')) {
        res.writeHead(422)
        res.end()
        return
      }
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ text: 'Does this bus go to the museum?' }))
    } else if (path === '/v1/audio/speech') {
      const data = JSON.parse(body.toString())
      if (data.voice !== 'test-voice') {
        res.writeHead(422)
        res.end()
        return
      }
      modelIDs.push(data.model)
      res.writeHead(200, { 'content-type': 'audio/wav' })
      res.end(sample)
    } else if (path === '/v1/chat/completions') {
      const { model, messages } = JSON.parse(body.toString())
      const system = messages[0].content
      modelIDs.push(model)
      const answer = system.includes('情景设计师')
        ? plan
        : system.includes('first two lines') || system.includes('already offered')
          ? opening
          : system.includes('live English speaking')
            ? reply
            : 'Hello there!'
      res.writeHead(200, { 'content-type': 'text/event-stream' })
      for (const content of [answer.slice(0, 7), answer.slice(7)]) {
        res.write('data: ' + JSON.stringify({ choices: [{ delta: { content } }] }) + '\n\n')
      }
      res.end('data: [DONE]\n\n')
    } else {
      res.writeHead(404)
      res.end()
    }
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const address = server.address()
  if (typeof address !== 'object' || !address) throw new Error('no fixture address')
  const base = 'http://127.0.0.1:' + address.port + '/v1'
  try {
    await page.addInitScript((audio) => {
      navigator.mediaDevices.getUserMedia = async () => {
        const ctx = new AudioContext()
        const dest = ctx.createMediaStreamDestination()
        const source = ctx.createBufferSource()
        source.buffer = await ctx.decodeAudioData(Uint8Array.from(atob(audio), (c) => c.charCodeAt(0)).buffer)
        source.connect(dest)
        source.start(ctx.currentTime + 0.45)
        return dest.stream
      }
    }, sample.toString('base64'))
    await page.goto('/')
    await action(page, '练习设置').click()
    await action(page, 'AI 服务').click()
    for (const [kind, name] of [
      ['对话与出题', 'chat'],
      ['语音识别', 'listen'],
      ['英文朗读', 'speak'],
    ]) {
      await action(page, kind).click()
      await page.getByLabel('服务商').selectOption('custom')
      await page.getByLabel('Base URL').fill(base)
      await page.getByLabel('模型名称').fill('fixture-' + name)
      if (name === 'chat') {
        await page.getByLabel('API Key').fill(secret)
        await page.getByLabel('将密钥保存在 Mac 钥匙串').uncheck()
      }
      if (name === 'speak') await page.getByLabel('音色 ID').fill('test-voice')
      await action(page, name === 'speak' ? '测试并试听' : '测试连接').click()
      await expect(page.locator('.service-success')).toContainText(name === 'listen' ? 'museum' : '连接成功')
    }
    await action(page, '保存并启用').click()
    await expect(page.locator('dialog')).toHaveCount(0)
    await page.reload()
    await expect(page.locator('.cloud-notice')).toContainText('录音')
    await action(page, '切换场景').click()
    await action(page, 'AI 定制').click()
    await page.getByLabel('今天想练什么？').fill('坐公交车去博物馆')
    await action(page, '生成场景').click()
    await expect(page.locator('.created-question')).toContainText('How can I help you?')
    await action(page, '保存并开始').click()
    await action(page, '打断并说').click()
    await expect(page.locator('.my-line')).toContainText('Does this bus go to the museum?')
    await expect(page.locator('h1')).toContainText('travel card')
    await expect(page.locator('.goals .done')).toHaveCount(1)
    await expect(page.locator('.support .meaning')).toContainText('go to')
    await expect(page.locator('.mascot.speaking')).toBeVisible()
    await expect.poll(() => uploadPaths.filter((path) => path.endsWith('transcriptions')).length).toBe(2)
    expect(uploadPaths.filter((path) => path.endsWith('completions'))).toHaveLength(4)
    expect(modelIDs).toContain('fixture-chat')
    expect(modelIDs).toContain('fixture-speak')
    const spokenBeforeReplay = modelIDs.filter((id) => id === 'fixture-speak').length
    await expect(action(page, '听一遍')).toBeVisible()
    await action(page, '听一遍').click()
    await expect(page.locator('.mascot.speaking')).toBeVisible()
    expect(modelIDs.filter((id) => id === 'fixture-speak')).toHaveLength(spokenBeforeReplay)
    expect(await page.evaluate(() => JSON.stringify(localStorage))).not.toContain(secret)
    expect(await (await request.get('/api/services')).text()).not.toContain(secret)
    await action(page, '练习设置').click()
    await action(page, 'AI 服务').click()
    await expect(page.getByLabel('API Key')).toHaveValue('')
    await page.getByRole('button', { name: /管理密钥/ }).click()
    await action(page, '删除').click()
    await action(page, '确认删除').click()
    await expect(page.locator('.service-success')).toContainText('已删除')
    await action(page, '关闭').click()
    await expect(page.locator('.cloud-mark')).toHaveCount(0)
    const data = await (await request.get('/api/services')).json()
    expect(data.routes.chat.provider).toBe('local')
    expect(data.session).toEqual([])
  } finally {
    const data = await (await request.get('/api/services')).json()
    if (data.session.some((e: { base: string }) => e.base === base)) {
      await request.post('/api/services/forget', {
        headers: { 'x-speakroom-version': data.version },
        data: { provider: 'custom', base },
      })
    }
    server.closeAllConnections()
    server.close()
  }
})

test('switching service providers isolates keys, invalid address and missing key have inline guidance', async ({
  page,
}) => {
  await page.goto('/')
  await action(page, '练习设置').click()
  await action(page, 'AI 服务').click()
  await page.getByLabel('服务商').selectOption('deepseek')
  await action(page, '保存并启用').click()
  await expect(page.getByRole('alert')).toContainText('API Key')
  await page.getByLabel('API Key').fill('only-for-original')
  await page.getByLabel('服务商').selectOption('custom')
  await expect(page.getByLabel('API Key')).toHaveValue('')
  await page.getByLabel('Base URL').fill('http://insecure.test/v1')
  await action(page, '测试连接').click()
  await expect(page.getByRole('alert')).toContainText('HTTPS')
  await action(page, '全部用本机').click()
  await action(page, '关闭').click()
  expect(await page.evaluate(() => JSON.stringify(localStorage))).not.toContain('only-for-original')
})

test('the narrow settings sheet keeps the action reachable and remembers drafts across tabs', async ({
  page,
}) => {
  await page.setViewportSize({ width: 360, height: 720 })
  await page.goto('/')
  await action(page, '练习设置').click()
  await page.getByLabel('每日开口目标').selectOption('10')
  await action(page, 'AI 服务').click()
  await action(page, '英文朗读').click()
  await page.getByLabel('服务商').selectOption('custom')
  await page.getByLabel('Base URL').fill('http://127.0.0.1:3999/v1')
  await page.getByLabel('音色 ID').fill('bright')
  await page.getByLabel('API Key').fill('fixture-example')
  await page.getByLabel('将密钥保存在 Mac 钥匙串').uncheck()
  await expect(action(page, '保存并启用')).toBeInViewport({ ratio: 1 })
  expect(await page.locator('.panel-body').evaluate((el) => el.clientWidth === el.scrollWidth)).toBeTruthy()
  await action(page, '练习偏好').click()
  await action(page, '检查并保存 AI 服务设置').click()
  await expect(page.getByLabel('API Key')).toHaveValue('fixture-example')
  await expect(page.getByLabel('将密钥保存在 Mac 钥匙串')).not.toBeChecked()
  await expect(page.getByLabel('音色 ID')).toHaveValue('bright')
  await action(page, '语音识别').click()
  await page.getByLabel('服务商').selectOption('custom')
  await expect(page.getByLabel('Base URL')).toHaveValue('http://127.0.0.1:3999/v1')
  await expect(page.getByLabel('将密钥保存在 Mac 钥匙串')).not.toBeChecked()
  await page.getByLabel('API Key').fill('new-test-key')
  await expect(page.getByLabel('将密钥保存在 Mac 钥匙串')).not.toBeChecked()
  await action(page, '全部用本机').click()
  await action(page, '保存并启用').click()
  await expect(page.locator('dialog')).toHaveCount(0)
  await expect(page.locator('.goal-max')).toContainText('10 分钟')
  expect(await page.evaluate(() => JSON.stringify(localStorage))).not.toContain('new-test-key')
})

test('a stale configuration must be reloaded before any new external service is used', async ({
  page,
  request,
}) => {
  const first = await request.get('/api/services')
  expect(first.headers()['x-speakroom-test']).toBe('1')
  await page.goto('/')
  await action(page, '练习设置').click()
  await action(page, 'AI 服务').click()
  await expect(page.getByLabel('服务商')).toHaveValue('local')
  const changed = await request.post('/api/services', {
    headers: { 'x-speakroom-version': (await first.json()).version },
    data: { routes: {} },
  })
  expect(changed.status()).toBe(200)
  await action(page, '保存并启用').click()
  await expect(page.getByRole('alert')).toContainText('重新载入')
  await expect(action(page, '保存并启用')).toBeDisabled()
  await action(page, '放弃本页修改，载入最新设置').click()
  await expect(page.locator('.service-success')).toContainText('已载入')
  await action(page, '保存并启用').click()
  await expect(page.locator('dialog')).toHaveCount(0)
})

test('restarting without a temporary key offers setup before the mic opens', async ({ page }) => {
  await page.route('**/api/services', async (route) => {
    const response = await route.fetch()
    const data = await response.json()
    data.missing = ['listen']
    data.routes.listen = {
      provider: 'groq',
      model: 'whisper-large-v3-turbo',
      base: 'https://api.groq.com/openai/v1',
      voice: '',
    }
    await route.fulfill({ response, json: data })
  })
  await page.goto('/')
  await expect(action(page, '点击说话')).toBeDisabled()
  await page.keyboard.press('Space')
  await expect(action(page, '等待授权')).toHaveCount(0)
  await action(page, '语音识别需要密钥 · 去设置').click()
  await expect(page.getByLabel('服务商')).toHaveValue('groq')
  await expect(action(page, '语音识别')).toHaveAttribute('aria-pressed', 'true')
})
