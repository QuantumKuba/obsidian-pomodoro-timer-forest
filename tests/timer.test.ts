import { test } from 'node:test'
import { strict as assert } from 'node:assert'
import Timer from '../src/Timer'
import { recoveryBreakMinutes } from '../src/services/Progression'

const MIN = 60_000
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
