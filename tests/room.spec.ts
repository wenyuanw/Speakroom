import { test, expect, type Page } from '@playwright/test'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'

// Exercise the real browser AudioWorklet, local recognition, MLX, and Kokoro.
// Only the input device is replaced: no microphone permission or hardware is used.
async function mic(page: Page, lines: string[]) {
  const dir = mkdtempSync(path.join(tmpdir(), 'speakroom-'))
  const audio = lines.map((text, idx) => {
    const file = path.join(dir, idx + '.wav')
    execFileSync('/usr/bin/say', [
      '-v',
      'Samantha',
      '-r',
      '132',
      '--file-format=WAVE',
      '--data-format=LEI16@16000',
      '-o',
      file,
      text,
    ])
    return readFileSync(file).toString('base64')
  })
  rmSync(dir, { recursive: true })
  await page.addInitScript((buffers) => {
    const tracks: MediaStreamTrack[] = []
    const status = { requests: 0, tracks }
    Object.assign(window, { testMic: status })
    navigator.mediaDevices.getUserMedia = async () => {
      const sample = buffers[status.requests++]
      const ac = new AudioContext()
      const dest = ac.createMediaStreamDestination()
      const track = dest.stream.getAudioTracks()[0]
      tracks.push(track)
      if (sample) {
        const source = ac.createBufferSource()
        source.buffer = await ac.decodeAudioData(Uint8Array.from(atob(sample), (c) => c.charCodeAt(0)).buffer)
        source.connect(dest)
        source.start(ac.currentTime + 0.45)
        source.onended = () => source.disconnect()
      }
      const stop = track.stop.bind(track)
      track.stop = () => {
        stop()
        void ac.close()
      }
      return dest.stream
    }
  }, audio)
}

async function tracks(page: Page) {
  return page.evaluate(() => {
    const state = (window as Window & { testMic?: { requests: number; tracks: MediaStreamTrack[] } }).testMic!
    return [state.requests, state.tracks.filter((t) => t.readyState === 'live').length]
  })
}
async function stored(page: Page) {
  return page.evaluate(() => JSON.parse(localStorage.getItem('speakroom.v1.book')!))
}
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })
async function shot(page: Page, label: string) {
  await page.screenshot({ path: test.info().outputPath(label + '.png'), animations: 'disabled' })
}

test.beforeEach(async ({ page, request }) => {
  expect((await request.get('/api/services')).headers()['x-speakroom-test']).toBe('1')
  await expect
    .poll(
      async () => {
        const data = await (await request.get('/api/health')).json()
        return [data.teacher, data.voice]
      },
      { timeout: 60000 },
    )
    .toEqual(['ready', 'ready'])
  page.on('pageerror', (e) => {
    throw e
  })
})

test('real turn, interrupt, repeat, recover after refresh, finish and remove a record', async ({ page }) => {
  await mic(page, ['Could I get a latte, please?', 'A medium one, please.', 'A large one, please.'])
  await page.goto('/')
  await expect(button(page, '点击说话')).toBeVisible()
  const original = await page.locator('.primary').boundingBox()
  await button(page, '听一遍').click()
  await expect(button(page, '停止播放')).toBeVisible()
  await button(page, '打断并说').click()
  await expect(button(page, '说完了')).toBeVisible()
  await shot(page, 'record')
  await expect(page.locator('.my-line')).toContainText(/latte/i)
  await expect(page.locator('.goals .done')).toHaveCount(1)
  await expect(page.locator('h1')).toHaveText(/size|small|medium|large/i)
  await expect(button(page, '打断并说')).toBeVisible()
  await button(page, '打断并说').click()
  await expect(button(page, '说完了')).toBeVisible()
  await expect(page.locator('.my-line')).toContainText(/medium/i)
  await expect(page.locator('.goals .done')).toHaveCount(2)
  await expect(page.locator('.feedback .meaning')).toBeVisible()
  await expect.poll(() => tracks(page)).toEqual([2, 0])
  const middle = await page.locator('.primary').boundingBox()
  expect(Math.abs(middle!.y - original!.y)).toBeLessThan(8)
  await shot(page, 'two-turns')
  await button(page, '回听我的录音').click()
  await expect(button(page, '停止播放')).toBeVisible()
  await button(page, '重说这一句').click()
  await expect(button(page, '取消重说')).toBeVisible()
  await button(page, '重新说').click()
  await expect(page.locator('.my-line')).toContainText(/large/i)
  await expect(page.locator('.feedback .meaning')).toBeVisible()
  const firstGoal = page.locator('.goals').getByRole('checkbox').first()
  await expect(firstGoal).toBeChecked()
  await firstGoal.click()
  await expect(firstGoal).not.toBeChecked()
  await expect(page.locator('.goals .done')).toHaveCount(1)
  const before = await stored(page)
  expect(before.current.turns).toHaveLength(2)
  expect(before.current.turns[0].answer.zh).not.toBe('')
  expect(JSON.stringify(before)).not.toContain('pcm')
  await page.reload()
  await expect(page.locator('.my-line')).toContainText(/large/i)
  await expect(firstGoal).not.toBeChecked()
  await firstGoal.press('Space')
  await expect(firstGoal).toBeChecked()
  await expect(page.locator('.goals .done')).toHaveCount(2)
  await expect(button(page, '回听我的录音')).toHaveCount(0)
  await button(page, '结束练习').click()
  await page.getByRole('dialog').getByRole('button', { name: '结束练习' }).click()
  await expect(page.getByRole('heading', { name: '本次练习回顾' })).toBeVisible()
  await shot(page, 'recap')
  await button(page, '关闭').click()
  await button(page, '练习记录').click()
  await page.locator('.session-row').click()
  await button(page, '删除记录').click()
  await button(page, '确认删除').click()
  await expect(page.getByText('还没有练习记录')).toBeVisible()
  expect((await stored(page)).history).toHaveLength(0)
})

test('slow shadowing, review, use answer and continue hands free, then cancel', async ({ page }) => {
  await mic(page, ['Could I get a latte, please?'])
  await page.goto('/')
  await page.getByRole('switch', { name: '连续对话' }).click()
  await button(page, '跟读这句').click()
  await expect(button(page, '开始跟读')).toBeVisible()
  await button(page, '开始跟读').click()
  await expect(page.getByText('识别出的用词和顺序与示范一致')).toBeVisible()
  expect((await stored(page)).current.turns).toHaveLength(0)
  await shot(page, 'shadow')
  await button(page, '回听跟读录音').click()
  await button(page, '用这句回答').click()
  await expect(page.locator('.my-line')).toContainText(/latte/i)
  await expect(button(page, '说完了')).toBeVisible()
  await expect.poll(() => tracks(page)).toEqual([2, 1])
  await button(page, '取消录音').click()
  await expect.poll(() => tracks(page)).toEqual([2, 0])
  expect((await stored(page)).current.turns).toHaveLength(1)
})

test('permission denial can be dismissed without losing the prompt', async ({ page }) => {
  await page.addInitScript(() => {
    navigator.mediaDevices.getUserMedia = () => Promise.reject(new DOMException('denied', 'NotAllowedError'))
  })
  await page.goto('/')
  await expect(button(page, '点击说话')).toBeVisible()
  await page.keyboard.press('Space')
  await expect(page.getByRole('alert')).toContainText('麦克风权限未开启')
  await shot(page, 'permission')
  await button(page, '关闭提示').click()
  await expect(page.locator('h1')).toContainText('What can I get')
  expect((await stored(page)).current.turns).toHaveLength(0)
})

test('try a voice, change level, switch scenes, hide translations and keep settings', async ({ page }) => {
  await mic(page, [])
  await page.goto('/')
  await button(page, '换个说法').click()
  await expect(page.locator('.sample')).toContainText('iced tea')
  await button(page, '隐藏').click()
  await expect(page.locator('.sample')).toHaveCount(0)
  await button(page, '显示提示').click()
  await button(page, '语速 1.0×').click()
  await page.keyboard.press('Escape')
  await expect(page.locator('.speed-list')).toHaveCount(0)
  await expect(button(page, '语速 1.0×')).toBeFocused()
  await page.keyboard.press('Enter')
  await button(page, '0.85×').click()
  await button(page, '难度 初级').click()
  await button(page, '进阶').click()
  await expect(button(page, '难度 进阶')).toBeVisible()
  await button(page, '切换场景').click()
  await expect(page.locator('.scene-option')).toHaveCount(6)
  await button(page, '中级').click()
  await button(page, '酒店入住').click()
  await expect(page.locator('h1')).toContainText('reservation')
  await expect(button(page, '难度 中级')).toBeVisible()
  await button(page, '隐藏中文').click()
  await expect(page.locator('.support .meaning')).toHaveCount(0)
  await button(page, '练习设置').click()
  await page.locator('#voice').selectOption('bm_george')
  await page.locator('#send').selectOption('0')
  await page.locator('#goal').selectOption('10')
  const speaker = page.waitForResponse(
    (r) => r.url().endsWith('/api/speak') && r.request().postDataJSON().voice === 'bm_george',
  )
  await button(page, '试听').click()
  expect((await speaker).status()).toBe(200)
  await button(page, '保存设置').click()
  await page.reload()
  await expect(page.locator('h1')).toContainText('reservation')
  await expect(button(page, '显示中文')).toBeVisible()
  expect((await stored(page)).settings).toMatchObject({
    voice: 'bm_george',
    level: 'normal',
    speed: 0.85,
    silence: 0,
    translation: false,
    goal: 10,
  })
  await expect.poll(() => tracks(page)).toEqual([0, 0])
})

test('manual send, retry after coach failure without recording again, and goodbye', async ({ page }) => {
  await mic(page, ['Thanks, goodbye.'])
  await page.goto('/')
  await button(page, '练习设置').click()
  await page.locator('#send').selectOption('0')
  await page.locator('#auto').click()
  await button(page, '保存设置').click()
  await page.route('**/api/coach', (r) => r.fulfill({ status: 503, json: { detail: '请稍后再试。' } }), {
    times: 1,
  })
  await button(page, '点击说话').click()
  await expect(button(page, '说完了')).toBeVisible()
  await expect(page.locator('.record-notice')).toContainText(/4 \/ 45 秒/)
  await button(page, '说完了').click()
  await expect(page.getByRole('alert')).toContainText('请稍后再试')
  await button(page, '重试').click()
  await expect(page.locator('.my-line')).toContainText(/good.?bye|bye/i)
  await expect(button(page, '回顾对话')).toBeVisible()
  await expect(button(page, '停止播放')).toBeVisible()
  await expect(button(page, '停止播放')).toHaveCount(0)
  // The 450ms hands-free delay has passed. No new input should be requested.
  await page.waitForTimeout(700)
  expect(await tracks(page)).toEqual([1, 0])
  expect((await stored(page)).current.turns).toHaveLength(1)
})

test('changing tabs and canceling a pending permission release the device', async ({ page }) => {
  await mic(page, [])
  await page.goto('/')
  await button(page, '点击说话').click()
  await expect(button(page, '说完了')).toBeVisible()
  await page.evaluate(() => {
    Object.defineProperty(document, 'hidden', { configurable: true, value: true })
    document.dispatchEvent(new Event('visibilitychange'))
  })
  await expect(page.getByRole('alert')).toContainText('已关闭麦克风')
  await expect.poll(() => tracks(page)).toEqual([1, 0])
  await page.evaluate(() => {
    Object.defineProperty(document, 'hidden', { configurable: true, value: false })
    document.dispatchEvent(new Event('visibilitychange'))
    const get = navigator.mediaDevices.getUserMedia
    navigator.mediaDevices.getUserMedia = async () => {
      await new Promise((resolve) => window.addEventListener('allow-test-stream', resolve, { once: true }))
      return get()
    }
  })
  await button(page, '点击说话').click()
  await expect(button(page, '等待授权')).toBeDisabled()
  await page.keyboard.press('Escape')
  await page.evaluate(() => window.dispatchEvent(new Event('allow-test-stream')))
  await expect.poll(() => tracks(page)).toEqual([2, 0])
  expect((await stored(page)).current.turns).toHaveLength(0)
})

test('long recaps keep the action on screen and allow reviewing the last message', async ({ page }) => {
  await page.goto('/')
  await expect(button(page, '点击说话')).toBeVisible()
  await page.evaluate(() => {
    const key = 'speakroom.v1.book'
    const data = JSON.parse(localStorage.getItem(key)!)
    data.current.turns = Array.from({ length: 12 }, (_, idx) => ({
      id: crypto.randomUUID(),
      at: Date.now(),
      seconds: 3,
      human: 'I would like a large latte, please.',
      answer: {
        en: 'What else can I get for you? ' + (idx + 1),
        zh: '还想要点什么吗？',
        hint: 'That is all, thanks.',
        hintZh: '就这些，谢谢。',
        better: '',
        note: '可以直接这样说。',
        completed: [1, 2],
      },
    }))
    localStorage.setItem(key, JSON.stringify(data))
  })
  await page.reload()
  await button(page, '结束练习').click()
  await page.getByRole('dialog').getByRole('button', { name: '结束练习' }).click()
  for (const [width, height] of [
    [1280, 720],
    [390, 750],
    [320, 610],
  ]) {
    await page.setViewportSize({ width, height })
    await expect(button(page, '再练一次')).toBeInViewport({ ratio: 0.98 })
    await page.locator('.panel-body').evaluate((el) => (el.scrollTop = el.scrollHeight))
    await expect(page.locator('.script .speech').last()).toBeInViewport()
    await expect(button(page, '再练一次')).toBeInViewport({ ratio: 0.98 })
    await shot(page, 'long-recap-' + width)
    await page.locator('.panel-body').evaluate((el) => (el.scrollTop = 0))
  }
  await button(page, '再练一次').click()
  await expect(page.locator('dialog')).toHaveCount(0)
  expect((await stored(page)).history).toHaveLength(1)
  expect((await stored(page)).current.turns).toHaveLength(0)
})

test('responsive practice controls and scene picker fit without horizontal scrolling', async ({ page }) => {
  await page.goto('/')
  await expect(button(page, '点击说话')).toBeVisible()
  await page.evaluate(() => document.fonts.ready)
  for (const [width, height] of [
    [1440, 900],
    [1280, 720],
    [1024, 768],
    [864, 680],
    [768, 1024],
    [600, 780],
    [395, 740],
    [390, 844],
    [320, 640],
  ]) {
    await page.setViewportSize({ width, height })
    await expect(button(page, '点击说话')).toBeInViewport({ ratio: 0.98 })
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width)
    expect(await page.locator('.stage').evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThan(2)
    await shot(page, 'home-' + width)
    await button(page, width <= 860 ? '更换练习场景' : '切换场景').click()
    await expect(page.locator('.scene-option')).toHaveCount(6)
    expect(await page.locator('.panel-body').evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThan(
      2,
    )
    await shot(page, 'scene-picker-' + width)
    await page.keyboard.press('Escape')
    await expect(page.locator('dialog')).toHaveCount(0)
  }
})

test('a real generated roleplay can be practiced, saved, reopened and removed independently', async ({
  page,
}) => {
  await mic(page, ["They don't fit my feet."])
  await page.goto('/')
  await button(page, '切换场景').click()
  await button(page, 'AI 定制').click()
  await button(page, '退换商品').click()
  await expect(page.getByLabel('今天想练什么？')).toHaveValue(/鞋/)
  await button(page, '生成场景').click()
  await expect(button(page, '取消生成')).toBeVisible()
  await expect(button(page, '保存并开始')).toBeVisible({ timeout: 45000 })
  await expect(page.locator('.created .roles')).toContainText('顾客')
  await expect(page.locator('.created li')).toHaveCount(3)
  await expect(page.locator('.created-question')).toContainText(/[a-z]+/i)
  await shot(page, 'custom-preview')
  await button(page, '保存并开始').click()
  await expect(page.locator('.scene-title small')).toContainText('顾客')
  await expect(button(page, '打断并说')).toBeVisible()
  await button(page, '打断并说').click()
  await expect(page.locator('.my-line')).toContainText(/fit/i)
  await expect(page.locator('.feedback .meaning')).toBeVisible()
  const book = await stored(page)
  expect(book.current.custom.id).toBe(book.library[0].id)
  expect(book.current.turns[0].answer.completed.length).toBeGreaterThan(0)
  await page.reload()
  await expect(page.locator('.my-line')).toContainText(/fit/i)
  await button(page, '切换场景').click()
  await button(page, '咖啡店点单').click()
  await button(page, '切换场景').click()
  await button(page, '我的场景').click()
  await expect(page.locator('.library-row')).toHaveCount(1)
  await page.locator('.library-row .icon-btn').click()
  await button(page, '确认移除').click()
  await button(page, '关闭').click()
  expect((await stored(page)).library).toHaveLength(0)
  await button(page, '练习记录').click()
  await page.locator('.session-row').click()
  await expect(page.locator('.session-summary')).toContainText(book.current.custom.title)
  await button(page, '再练一次').click()
  await expect(page.locator('h1')).toHaveText(book.current.custom.opening.en)
})

test('a canceled AI scene request cannot replace the ongoing practice', async ({ page }) => {
  await page.goto('/')
  await button(page, '切换场景').click()
  await button(page, 'AI 定制').click()
  await button(page, '谈加薪').click()
  await button(page, '生成场景').click()
  await button(page, '取消生成').click()
  await expect(button(page, '生成场景')).toBeEnabled()
  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expect(page.locator('h1')).toContainText('What can I get')
  expect((await stored(page)).library).toHaveLength(0)
})

test('rehearse a correction in history without altering a finished conversation', async ({ page }) => {
  await mic(page, ['I went to the beach yesterday.'])
  await page.goto('/')
  await expect(button(page, '点击说话')).toBeVisible()
  await page.evaluate(() => {
    const key = 'speakroom.v1.book'
    const data = JSON.parse(localStorage.getItem(key)!)
    data.history = [
      {
        ...data.current,
        id: crypto.randomUUID(),
        scene: 'open',
        turns: [
          {
            id: crypto.randomUUID(),
            at: Date.now(),
            seconds: 2.5,
            human: 'I go to the beach yesterday.',
            answer: {
              en: 'How was the beach?',
              zh: '海边怎么样？',
              hint: 'It was fun.',
              hintZh: '很好玩。',
              completed: [1],
              better: 'I went to the beach yesterday.',
              note: '昨天的事用过去时。',
            },
          },
        ],
      },
    ]
    localStorage.setItem(key, JSON.stringify(data))
  })
  await page.reload()
  await button(page, '练习记录').click()
  await page.locator('.session-row').click()
  const before = await stored(page)
  await button(page, '跟读改进后的句子').click()
  await expect(page.locator('.target p')).toContainText('I went')
  await button(page, '开始跟读').click()
  await expect(page.getByLabel('麦克风音量')).toBeVisible()
  await expect(page.locator('.shadow-practice .speech')).toContainText(/beach/i)
  await expect(button(page, '用这句回答')).toHaveCount(0)
  await expect.poll(() => tracks(page)).toEqual([1, 0])
  await shot(page, 'review-a-line')
  await button(page, '完成跟读').click()
  await expect(page.getByRole('heading', { name: '练习详情' })).toBeVisible()
  expect(await stored(page)).toEqual(before)
})

test('blank prompt can start an AI roleplay, and clearing custom text gets another topic', async ({
  page,
}) => {
  await page.goto('/')
  await button(page, '切换场景').click()
  await button(page, 'AI 定制').click()
  await button(page, '进阶').click()
  const payloads: string[] = []
  await page.route('**/api/scenes', async (route) => {
    const { topic, level } = route.request().postDataJSON()
    expect(level).toBe('challenge')
    payloads.push(topic)
    await route.fulfill({ status: 200, body: JSON.stringify({ error: '请换一个话题重试。' }) + '\n' })
  })
  for (let i = 0; i < 2; i++) {
    await button(page, '随机生成场景').click()
    await expect(page.getByRole('alert')).toContainText('重试')
    expect(payloads[i].length).toBeGreaterThan(12)
    await expect(page.getByLabel('今天想练什么？')).toHaveValue(payloads[i])
    await button(page, '清空').click()
  }
  expect(payloads[0]).not.toBe(payloads[1])
})

test('a replay reuses the sound but switching voices and speeds requests a fresh reading', async ({
  page,
}) => {
  const calls: { speed: number; voice: string }[] = []
  page.on('request', (request) => {
    if (request.url().endsWith('/api/speak')) calls.push(request.postDataJSON())
  })
  await page.goto('/')
  await button(page, '听一遍').click()
  await expect(page.locator('.mascot.speaking')).toBeVisible()
  await button(page, '停止播放').click()
  await button(page, '听一遍').click()
  await expect(page.locator('.mascot.speaking')).toBeVisible()
  expect(calls).toHaveLength(1)
  await button(page, '练习设置').click()
  await page.getByLabel('陪练声音').selectOption('bf_emma')
  await button(page, '保存设置').click()
  await button(page, '听一遍').click()
  await expect(page.locator('.mascot.speaking')).toBeVisible()
  await button(page, '语速 1.0×').click()
  await button(page, '0.7×').click()
  await expect
    .poll(() => calls.map((body) => [body.speed, body.voice]))
    .toEqual([
      [1, 'af_heart'],
      [1, 'bf_emma'],
      [0.7, 'bf_emma'],
    ])
  await expect(page.locator('.mascot.speaking')).toBeVisible()
})
