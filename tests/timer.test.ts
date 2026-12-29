import { test } from 'node:test'
import { strict as assert } from 'node:assert'
import { Platform } from 'obsidian'
import Timer from '../src/Timer'
import { recoveryBreakMinutes } from '../src/services/Progression'
import { boardClock } from '../src/board/context'

const MIN = 60_000
// Notices are built from fragments
// eslint-disable-next-line @typescript-eslint/no-explicit-any
;(globalThis as any).DocumentFragment ??= class {
    createSpan() {}
    addEventListener() {}
}

const flush = () => new Promise((resolve) => setImmediate(resolve))

/** A Timer with fake game engine and task tracker; `calls` records what reached them, in order. */
function makeTimer(settings: Record<string, unknown> = {}, task?: Record<string, unknown>) {
    const calls: unknown[][] = []
    const record = (name: string) => (...args: unknown[]) => {
        calls.push([name, ...args])
        return null
    }
    const plugin = {
        getSettings: () => ({
            workLen: 25,
            breakLen: 5,
            autostart: false,
            lowFps: false,
            hyperfocusEnabled: false,
            hyperfocusCapMin: 180,
            hyperfocusCheckInMin: 0,
            hyperfocusRecoveryBreak: true,
            notificationSound: false,
            useSystemNotification: false,
            ...settings,
        }),
        forestEngine: {
            startSession: record('start'),
            completeSession: record('complete'),
            completeBreak: record('break'),
            abortSession: record('abort'),
            landHyperfocus: record('land'),
            updateProgress() {},
            activePlantStore: { set() {} },
        },
        tracker: {
            task,
            file: undefined,
            taskPinned: false,
            clear() {},
            updateActual: async (n = 1) => void calls.push(['actual', n]),
            appendBreadcrumb: async () => {},
        },
    }
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const timer = new Timer(plugin as any) as any
    timer.logger = { log: async () => undefined }
    timer.notify = () => {}
    let state: Record<string, unknown> = {}
    timer.subscribe((s: Record<string, unknown>) => (state = s))
    return { timer, calls, state: () => state, tick: (ms: number) => timer.tick(ms) }
}

const TASK = { path: 'n.md', fileName: 'n.md', name: 'Write', description: 'Write', tags: [], actual: 0, expected: 0, line: 0, blockLink: ' ^ab12' }

test('back-to-back sessions: the finished session is rewarded, not the one that auto-started', async () => {
    const t = makeTimer({ breakLen: 0, autostart: true }, TASK)
    t.timer.start()
    t.tick(25 * MIN)
    await flush()
    const names = t.calls.map((c) => c[0]).filter((n) => n !== 'actual')
    assert.deepEqual(names, ['start', 'complete', 'start'])
    assert.equal(t.state().inSession, true)
})

test('a hyperfocus recovery break lasts one break', async () => {
    const t = makeTimer()
    t.timer.startHyperfocus()
    t.tick(60 * MIN)
    await t.timer.land()
    assert.equal(t.state().mode, 'BREAK')
    assert.equal(t.state().duration, recoveryBreakMinutes(60, 5))

    t.timer.start()
    t.tick(recoveryBreakMinutes(60, 5) * MIN)
    await flush()
    assert.equal(t.state().mode, 'WORK')
    assert.equal(t.state().breakLen, 5)
})

test('reset during a long hyperfocus session lands it, with its pomodoros and break', async () => {
    const t = makeTimer({}, TASK)
    t.timer.startHyperfocus()
    t.tick(50 * MIN)
    t.timer.reset()
    await flush()
    await flush()
    assert.ok(t.calls.some((c) => c[0] === 'land' && c[1] === 50))
    assert.ok(t.calls.some((c) => c[0] === 'actual' && (c[1] as number) > 0))
    assert.equal(t.state().mode, 'BREAK')
    assert.equal(t.state().inSession, false)
})

test('reset during a short hyperfocus session ends its tree without rewards', () => {
    const t = makeTimer({}, TASK)
    t.timer.startHyperfocus()
    t.tick(5 * MIN)
    t.timer.reset()
    assert.deepEqual(t.calls.at(-1), ['land', 5])
    assert.ok(!t.calls.some((c) => c[0] === 'actual'))
    assert.equal(t.state().mode, 'WORK')
    assert.equal(t.state().inSession, false)
})

test('the board counts down in a focus session and up in hyperfocus', () => {
    const t = makeTimer({ hyperfocusEnabled: true })
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const clock = () => boardClock(t.state() as any)
    assert.deepEqual(clock(), { time: '25:00', ratio: 0 })
    t.timer.start()
    t.tick(5 * MIN)
    assert.deepEqual(clock(), { time: '20:00', ratio: 0.2 })

    t.timer.reset()
    t.timer.startHyperfocus()
    assert.deepEqual(clock(), { time: '00:00', ratio: 0 })
    t.tick(30 * MIN)
    assert.deepEqual(clock(), { time: '30:00', ratio: 0.5 })
    t.tick(35 * MIN)
    assert.equal(clock().time, '1:05:00')
})

const HELD = { hyperfocusEnabled: true, hyperfocusOfferExtend: true }

for (const action of ['reset', 'toggleMode', 'harvestEarly']) {
    test(`a finished session waiting at time-up counts in full on ${action}`, async () => {
        const t = makeTimer({ ...HELD, earlyHarvest: true }, TASK)
        t.timer.plugin.hasVisibleForestView = () => true
        t.timer.start()
        t.timer.markTaskDone()
        t.tick(25 * MIN)
        assert.equal(t.state().extendOffered, true)
        t.timer[action]()
        await flush()
        assert.deepEqual(t.calls.map((c) => c[0]), ['start', 'complete', 'actual'])
        assert.equal(t.state().mode, 'BREAK')
        assert.equal(t.state().inSession, false)
    })
}

test('hyperfocus lands once at its cap, however slow or broken the notes are', async () => {
    for (const log of [() => new Promise((r) => setTimeout(r, 5)), async () => Promise.reject(new Error('no folder'))]) {
        const t = makeTimer({}, TASK)
        t.timer.logger = { log }
        const error = console.error
        console.error = () => {}
        t.timer.startHyperfocus()
        t.tick(180 * MIN)
        for (let i = 0; i < 5; i++) t.tick(1000)
        await t.timer.land()
        await flush()
        console.error = error
        assert.equal(t.calls.filter((c) => c[0] === 'land').length, 1)
        assert.equal(t.calls.filter((c) => c[0] === 'actual').length, 1)
        assert.equal(t.state().mode, 'BREAK')
        assert.equal(t.state().inSession, false)
    }
})

test('starting hyperfocus during a session keeps the minutes already focused', () => {
    const t = makeTimer({}, TASK)
    t.timer.plugin.forestEngine.extendToHyperfocus = () => {}
    t.timer.start()
    t.tick(20 * MIN)
    t.timer.startHyperfocus()
    assert.equal(t.state().hyperfocus, true)
    assert.equal(t.state().elapsed, 20 * MIN)
    t.timer.startHyperfocus()
    assert.equal(t.state().elapsed, 20 * MIN)
})

test('a dive too short to grow a tree does not count as a pomodoro', async () => {
    const t = makeTimer({}, TASK)
    t.timer.startHyperfocus()
    t.tick(1 * MIN)
    await t.timer.land()
    assert.ok(!t.calls.some((c) => c[0] === 'actual'))
})

test('a skipped recovery break does not stretch the next one', async () => {
    const t = makeTimer()
    t.timer.startHyperfocus()
    t.tick(100 * MIN)
    await t.timer.land()
    assert.equal(t.state().duration, 20)
    t.timer.toggleMode()
    assert.equal(t.state().breakLen, 5)
})

test('pausing keeps the part of a second since the last tick', (ctx) => {
    let now = 1000
    ctx.mock.method(performance, 'now', () => now)
    const t = makeTimer({ lowFps: true })
    for (let i = 0; i < 10; i++) {
        t.timer.start()
        now += 700
        t.timer.pause()
        now += 5000
    }
    assert.equal(t.state().elapsed, 7000)

    // Starting a clock that already runs does not skip what it has not counted yet
    t.timer.start()
    now += 400
    t.timer.start()
    now += 600
    t.timer.clock.onmessage()
    assert.equal(t.state().elapsed, 8000)

    // Time-up during a pause waits for the session to be resumed
    t.tick(25 * MIN - 8000 - 100)
    now += 200
    t.timer.pause()
    assert.equal(t.state().elapsed, 25 * MIN)
    assert.equal(t.state().inSession, true)
    t.timer.start()
    t.timer.clock.onmessage()
    assert.equal(t.state().mode, 'BREAK')
})

test('hours asleep are not focus on a computer; a phone in the background carries on', (ctx) => {
    let now = 0
    ctx.mock.method(performance, 'now', () => now)
    ctx.after(() => (Platform.isMobile = false))
    for (const [isMobile, elapsed] of [[false, 10 * MIN + 1000], [true, 40 * MIN + 1000]] as const) {
        Platform.isMobile = isMobile
        const t = makeTimer()
        t.timer.startHyperfocus()
        t.tick(10 * MIN)
        now += 30 * MIN
        t.timer.clock.onmessage()
        now += 1000
        t.timer.clock.onmessage()
        assert.equal(t.state().elapsed, elapsed)
    }
})

test('changing a setting leaves a waiting recovery break and a running session alone', async () => {
    const settings: Record<string, unknown> = {}
    const t = makeTimer(settings)
    t.timer.startHyperfocus()
    t.tick(100 * MIN)
    await t.timer.land()
    t.timer.setupTimer()
    assert.equal(t.state().duration, 20)
    assert.equal(t.state().count, 20 * MIN)
    settings.breakLen = 10
    t.timer.setupTimer()
    assert.equal(t.state().duration, 10)

    t.timer.start()
    t.tick(MIN)
    Object.assign(settings, { breakLen: 3, workLen: 50 })
    t.timer.setupTimer()
    assert.equal(t.state().count, 10 * MIN)
    assert.equal(t.state().elapsed, MIN)
    assert.equal(t.state().running, true)
})

test('a session held at time-up rings once, when the time is up', async () => {
    const t = makeTimer(HELD, TASK)
    const rung: string[] = []
    t.timer.alert = (text: string) => rung.push(text)
    delete t.timer.notify
    t.timer.start()
    t.tick(25 * MIN)
    assert.equal(rung.length, 1)
    t.timer.finishHeldSession()
    await flush()
    await flush()
    assert.equal(rung.length, 1)

    // The break after it rings as usual
    t.timer.start()
    t.tick(5 * MIN)
    await flush()
    assert.equal(rung.length, 2)
})
