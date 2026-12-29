import { test } from 'node:test'
import { strict as assert } from 'node:assert'
import { readFileSync } from 'node:fs'
import { isDropValid, sameCardPlace } from '../src/board/dnd'
import { lanesInView, stepFrom } from '../src/board/lanes'

const source = readFileSync('src/board/BoardApp.svelte', 'utf8')
const styles = source.match(/<style>([\s\S]*?)<\/style>/)?.[1]
if (!styles) throw new Error('BoardApp styles should be present')
const boardStyles = styles
const dndSource = readFileSync('src/board/dnd.ts', 'utf8')
const cardSource = readFileSync('src/board/Card.svelte', 'utf8')

function rule(selector: string): string {
    const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    const blocks = [...boardStyles.matchAll(new RegExp(`(?:^|\\n)${escaped}\\s*\\{([^}]*)\\}`, 'g'))]
    assert.ok(blocks.length > 0, `Missing ${selector} style rule`)
    return blocks.map((block) => block[1]).join('\n')
}

test('board content can shrink to the narrow pane instead of widening it', () => {
    assert.match(rule('.pf-board'), /width:\s*100%/)
    assert.match(rule('.pf-board'), /min-width:\s*0/)
    assert.match(rule('.pf-board'), /overflow:\s*hidden/)
    assert.match(rule('.board-head'), /min-width:\s*0/)
    assert.match(rule('.head-row'), /width:\s*100%/)
    assert.match(rule('.head-row'), /min-width:\s*0/)
    assert.match(rule('h1'), /min-width:\s*0/)
    assert.match(rule('.pf-lanes'), /width:\s*100%/)
    assert.match(rule('.pf-lanes'), /box-sizing:\s*border-box/)
    assert.match(rule('.pf-lanes'), /min-width:\s*0/)
    assert.match(rule('.narrow .pf-lanes > :global(.pf-lane)'), /width:\s*calc\(100% - 22px\)/)
})

test('horizontal board controls scroll inside their own viewport on touch', () => {
    for (const selector of ['.pf-lanes', '.lane-tabs', '.tag-strip']) {
        const styles = rule(selector)
        assert.match(styles, /width:\s*100%/)
        assert.match(styles, /box-sizing:\s*border-box/)
        assert.match(styles, /overflow-x:\s*auto/)
        assert.match(styles, /overscroll-behavior-x:\s*contain/)
        assert.match(styles, /-webkit-overflow-scrolling:\s*touch/)
    }
})

test('card touch scrolling remains enabled while long press starts drag', () => {
    assert.match(cardSource, /touch-action:\s*pan-x pan-y pinch-zoom/)
    assert.match(cardSource, /-webkit-touch-callout:\s*none/)
    assert.match(dndSource, /dist > 8\) this\.cleanup\(\)/)
    assert.match(dndSource, /setTimeout\(\(\) => this\.begin\(\), 280\)/)
})

test('drag drop ignores unchanged places and outside-board targets', () => {
    const place = { lane: 1, index: 2 }
    assert.equal(sameCardPlace(place, place), true)
    assert.equal(sameCardPlace(place, { lane: 1, index: 3 }), false)
    assert.equal(isDropValid(place, null), false)
    assert.equal(isDropValid(place, place), false)
    assert.equal(isDropValid(place, { lane: 2, index: 0 }), true)
    assert.match(dndSource, /if \(!lane\) \{\s*this\.current = null\s*this\.target\.set\(null\)\s*return/)
    assert.match(dndSource, /e\.pointerId !== this\.pending\.pointerId/)
    assert.match(dndSource, /e\.key === 'Escape'/)
})

/** Lanes side by side with a gap of 12, scrolled so far. */
function laneRow(widths: number[], scrolled = 0) {
    let left = 16 - scrolled
    return widths.map((w) => {
        const lane = { left, right: left + w }
        left += w + 12
        return lane
    })
}

test('every lane that is mostly visible counts as in view', () => {
    const five = Array(5).fill(286)
    const view = { left: 0, right: 900 }
    assert.deepEqual(lanesInView(laneRow(five), view, 16), [0, 2])
    assert.deepEqual(lanesInView(laneRow(five, 298), view, 16), [1, 3])
    assert.deepEqual(lanesInView(laneRow(five, 802), view, 16), [3, 4])
    // One lane at a time, with the next one peeking in
    assert.deepEqual(lanesInView(laneRow([340, 340, 340], 352), { left: 0, right: 390 }, 16), [1, 1])
})

test('the lane buttons keep one lane for context and never skip one', () => {
    const five = laneRow(Array(5).fill(286))
    assert.equal(stepFrom(five, 0, 1, 358), 1)
    assert.equal(stepFrom(five, 0, 1, 868), 1)
    assert.equal(stepFrom(five, 0, 1, 1268), 3)
    assert.equal(stepFrom(five, 4, -1, 1268), 1)
    assert.equal(stepFrom(five, 4, 1, 868), 4)
    assert.equal(stepFrom(five, 0, -1, 868), 0)
    // Collapsed lanes are thin: more of them fit, and stepping back over full ones still shows each
    const mixed = laneRow([286, 286, 286, 286, 42, 42, 42, 286])
    assert.equal(stepFrom(mixed, 4, 1, 868), 7)
    assert.equal(stepFrom(mixed, 4, -1, 868), 2)
})

test('the lane tabs show whenever the lanes do not fit, and keep still while a card is dragged', () => {
    assert.match(source, /narrow \? !showStats : crowded/)
    assert.doesNotMatch(rule('.lane-tabs.dragging .tab:not(.add)'), /height/)
})

test('the lanes have a scrollbar of their own on the desktop', () => {
    // Any other scrollbar-color, which Obsidian sets on the body, turns ::-webkit-scrollbar off
    assert.match(rule(':global(body:not(.is-mobile)) .pf-lanes'), /scrollbar-color:\s*auto/)
    assert.match(rule(':global(body:not(.is-mobile)) .pf-lanes::-webkit-scrollbar'), /height:\s*12px/)
})
