import { test } from 'node:test'
import { strict as assert } from 'node:assert'
import VillageLife from '../src/render/VillageLife'
import { anchoredScrollOffset, centeredScrollOffset, clampVillageZoom, clampedPanOffset, initialVillageZoom, panOverflow, pinchAnchor, pinchZoom, pointerMovementExceeded, VILLAGE_ZOOM_MAX, VILLAGE_ZOOM_MIN, VILLAGE_ZOOM_TOUCH_DEFAULT } from '../src/forest/villageZoom'

test('village zoom stays within bounds while allowing continuous pinch levels', () => {
    assert.equal(clampVillageZoom(0.5), 1)
    assert.equal(clampVillageZoom(1.76), 1.76)
    assert.equal(clampVillageZoom(3), 2.5)
    assert.equal(clampVillageZoom(1.23456), 1.235)
    assert.equal(clampVillageZoom(Number.NaN), 1)
    assert.equal(clampVillageZoom(Number.POSITIVE_INFINITY), VILLAGE_ZOOM_MIN)
    assert.equal(clampVillageZoom(VILLAGE_ZOOM_MAX), VILLAGE_ZOOM_MAX)
})

test('coarse-pointer screens open at a larger but bounded map zoom', () => {
    assert.equal(initialVillageZoom(true), VILLAGE_ZOOM_TOUCH_DEFAULT)
    assert.ok(initialVillageZoom(true) > VILLAGE_ZOOM_MIN)
    assert.ok(initialVillageZoom(true) <= VILLAGE_ZOOM_MAX)
    assert.equal(initialVillageZoom(false), VILLAGE_ZOOM_MIN)
})

test('zoom keeps the camera center anchored and clamps when content fits', () => {
    assert.equal(centeredScrollOffset(0.5, 800, 400), 200)
    assert.equal(centeredScrollOffset(1, 800, 400), 400)
    assert.equal(centeredScrollOffset(0.1, 200, 400), 0)
    assert.equal(centeredScrollOffset(2, 800, 400), 400)
})

test('pinch zoom keeps the content under the fingers anchored', () => {
    assert.equal(anchoredScrollOffset(0.5, 1200, 300, 400), 300)
    assert.equal(anchoredScrollOffset(0.5, 1200, 100, 400), 500)
    assert.equal(anchoredScrollOffset(0.5, 200, 100, 400), 0)
})

test('pinch zoom calculations stay bounded and reversible', () => {
    assert.equal(pinchZoom(1.5, 200, 100), 1)
    assert.equal(pinchZoom(1.5, 200, 500), 2.5)
    assert.equal(pinchZoom(1.5, 0, 500), 1.5)
    assert.deepEqual(pinchAnchor(300, 200, 100, 50, 1200, 800), { x: 400 / 1200, y: 250 / 800 })
})

test('one-finger pan remains bounded to the scrollable area', () => {
    assert.equal(clampedPanOffset(100, 40, 400, 1200), 140)
    assert.equal(clampedPanOffset(790, 40, 400, 1200), 800)
    assert.equal(clampedPanOffset(100, -500, 400, 1200), 0)
    assert.equal(clampedPanOffset(0, 500, 400, 400), 0)
})

test('a swipe past the edge of the map is left for the panel to scroll', () => {
    assert.equal(panOverflow(100, 40, 400, 1200), 0)
    assert.equal(panOverflow(790, 40, 400, 1200), 30)
    assert.equal(panOverflow(100, -150, 400, 1200), -50)
    assert.equal(panOverflow(0, 60, 400, 400), 60)
})

test('touch movement distinguishes a tap or hold from deliberate panning', () => {
    assert.equal(pointerMovementExceeded(100, 100, 104, 100, 8), false)
    assert.equal(pointerMovementExceeded(100, 100, 108, 100, 8), true)
    assert.equal(pointerMovementExceeded(100, 100, 103, 104, 5), true)
})

test('a village scrolled out of view is marked, so its animations stop', () => {
    const page = globalThis as { IntersectionObserver?: unknown }
    let report: (entries: { isIntersecting: boolean }[]) => void = () => {}
    page.IntersectionObserver = class {
        constructor(cb: typeof report) {
            report = cb
        }
        observe() {}
        disconnect() {}
    }
    const marks = new Set<string>()
    const frame = { classList: { toggle: (name: string, on: boolean) => (on ? marks.add(name) : marks.delete(name)) } }
    const life = new VillageLife()
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    ;(life as any).watch(frame)
    report([{ isIntersecting: false }])
    assert.ok(marks.has('pf-offscreen'))
    report([{ isIntersecting: true }])
    assert.ok(!marks.has('pf-offscreen'))
    delete page.IntersectionObserver
})
