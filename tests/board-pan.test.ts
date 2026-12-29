import { test } from 'node:test'
import { strict as assert } from 'node:assert'
import { readFileSync } from 'node:fs'
import { settleAt, wheelPan, type WheelGesture, type WheelInput } from '../src/board/pan'

const wheel = (over: Partial<WheelInput>): WheelInput => ({
    at: 0, deltaY: 100, deltaMode: 0, native: false, vertical: false, left: 0, max: 800, page: 600, stops: null, ...over,
})

/** Feeds events to the wheel logic with the lanes following it, and lists where they were sent. */
function roll(events: Partial<WheelInput>[], start: Partial<WheelInput> = {}) {
    let gesture: WheelGesture | null = null
    let left = start.left ?? 0
    return events.map((e) => {
        const r = wheelPan(gesture, wheel({ ...start, ...e, left }))
        gesture = r.gesture
        left = r.left ?? left
        return [r.left, r.hold]
    })
}

test('a vertical wheel moves the lanes sideways, up to the end of the board', () => {
    assert.deepEqual(roll([{ deltaY: 500 }, { at: 50, deltaY: 500 }, { at: 100 }]), [[500, true], [800, true], [null, false]])
    assert.deepEqual(roll([{ deltaY: -100 }]), [[null, false]], 'nothing to the left: the event stays with the browser')
    assert.deepEqual(roll([{ deltaY: 100, left: 0 }], { left: 799.5 }), [[null, false]], 'half a pixel is not room')
})

test('a second notch counts from where the first one is heading, not from a scroll still under way', () => {
    const first = wheelPan(null, wheel({}))
    assert.equal(wheelPan(first.gesture, wheel({ at: 30, left: 12 })).left, 200)
    assert.equal(wheelPan(first.gesture, wheel({ at: 1000, left: 12 })).left, 112, 'a new gesture starts from the lanes')
})

test('lines and pages become pixels', () => {
    assert.equal(wheelPan(null, wheel({ deltaY: 3, deltaMode: 1 })).left, 48)
    assert.equal(wheelPan(null, wheel({ deltaY: 1, deltaMode: 2 })).left, 600)
})

test('sideways, zooming and shifted wheels are left alone, and so is the rest of that gesture', () => {
    assert.deepEqual(roll([{ native: true }, { at: 20 }, { at: 600 }]), [[null, false], [null, false], [100, true]])
})

test('a roll that scrolls a long lane does not turn sideways at its end before a pause', () => {
    assert.deepEqual(roll([{ vertical: true }, { at: 100 }, { at: 380 }, { at: 900 }]), [[null, false], [null, false], [null, false], [100, true]])
})

test('at the end of a long lane, slow notches move on to the lanes without a longer pause', () => {
    assert.deepEqual(roll([{ vertical: true }, { at: 300 }, { at: 600 }, { at: 900 }]), [[null, false], [null, false], [100, true], [200, true]])
})

test('the momentum of a trackpad does not move on to the lanes, however long it lasts', () => {
    const momentum = Array.from({ length: 80 }, (_, i) => ({ at: 16 * (i + 1), deltaY: 5 }))
    assert.ok(roll([{ vertical: true }, ...momentum]).every(([left]) => left === null))
})

test('at the end of the board, slow notches move on to the long lane under the pointer', () => {
    const last = roll([{ deltaY: 800 }, { at: 300, vertical: true }, { at: 600, vertical: true }])
    assert.deepEqual(last, [[800, true], [null, true], [null, false]])
})

test('a roll that moves the lanes does not go on in the long lane that arrives under the pointer', () => {
    assert.deepEqual(roll([{ deltaY: 700 }, { at: 50, vertical: true }, { at: 100, vertical: true }]), [[700, true], [800, true], [null, true]])
})

test('on a narrow board a notch changes one lane and a flick does not skip any', () => {
    const narrow = { stops: [0, 354, 708, 800] }
    assert.deepEqual(roll([{}, { at: 30 }, { at: 60 }, { at: 90 }], narrow).map((r) => r[0]), [354, null, null, null])
    assert.deepEqual(roll([{}, { at: 200 }, { at: 400 }, { at: 600 }], narrow).map((r) => r[0]), [354, 708, 800, null])
    assert.deepEqual(roll([{ deltaY: -4 }], { ...narrow, left: 708 }), [[354, true]], 'one slow notch on a Mac')
    assert.deepEqual(roll([{ deltaY: 1 }, { at: 16, deltaY: 1 }, { at: 32, deltaY: 1 }], narrow).map((r) => r[0]), [null, null, 354])
})

test('a pan on a narrow board settles on the lane it was heading for', () => {
    const stops = [0, 354, 708]
    assert.equal(settleAt(stops, 100, 100, 390), 354)
    assert.equal(settleAt(stops, 40, 40, 390), 0)
    assert.equal(settleAt(stops, 254, -100, 390), 0)
    assert.equal(settleAt(stops, 708, 354, 390), 708)
})

test('a swipe that starts on a card reaches the lanes', () => {
    const body = readFileSync('src/board/Lane.svelte', 'utf8').match(/\n\.pf-lane-body \{([^}]*)\}/)?.[1] ?? ''
    assert.match(body, /overscroll-behavior-y:\s*contain/)
    assert.doesNotMatch(body, /overscroll-behavior(-x)?:/)
})
