import { test } from 'node:test'
import { strict as assert } from 'node:assert'
import {
    addBlock, blockLine, changeBlock, covered, formatLength, formatTime, insertBlock, keeps, layout, minutesFor, nextFree, parseBlockLine, parseDay,
    parseTime, pomodorosIn, removeBlock,
} from '../src/plan/PlanModel'

const H = 'Day planner'
const at = (h: number, m = 0) => h * 60 + m
const note = (...lines: string[]) => lines.join('\n')

test('reads times the way Day Planner writes them', () => {
    const read = (s: string) => {
        const b = parseBlockLine(s)
        return b && [b.start, b.end, b.label, b.checked]
    }
    assert.deepEqual(read('- [ ] 10:00 - 11:30 Write #deep [[Notes/Copy|the copy]] ^ab12'), [600, 690, 'Write the copy', false])
    assert.deepEqual(read('- [x] 9:05-9:30 **Call** [🍅:: 1/2]'), [545, 570, 'Call', true])
    assert.deepEqual(read('* 7:15 Run'), [435, 465, 'Run', null])
    assert.deepEqual(read('1. 1:30 pm - 2pm Lunch'), [810, 840, 'Lunch', null])
    assert.deepEqual(read('- 23:00 - 01:00 Night train'), [1380, 1500, 'Night train', null])
    for (const no of ['- 10 apples', '- [ ] Buy milk at 10:00', '10:00 not a list', '- 25:00 - 26:00 x', '  - 10:00 a note under a block', '- 10:000 x', '- 13:00 pm x']) {
        assert.equal(read(no), null, no)
    }
    assert.equal(parseTime('12am'), 0)
    assert.equal(parseTime('12:30 PM'), 750)
    assert.equal(parseTime('24:00'), 1440)
    assert.equal(parseTime('24:30'), null)
    assert.equal(formatTime(1440), '00:00')
    assert.equal(formatTime(at(13, 5), true), '1:05 pm')
    assert.equal(formatLength(90), '1h 30m')
})

test('a block of a task is a link to it', () => {
    const line = blockLine(600, 690, { linkText: 'Boards/Thesis', id: 'k3x', label: 'Write [draft] | copy' })
    assert.equal(line, '- 10:00 - 11:30 [[Boards/Thesis#^k3x|Write draft copy]]')
    const b = parseBlockLine(line)
    assert.deepEqual(b?.link, { path: 'Boards/Thesis', id: 'k3x' })
    assert.equal(b?.label, 'Write draft copy')
    assert.equal(b?.checked, null)
})

test('only the plan section counts, and code blocks do not', () => {
    const text = note('- 08:00 journal', '# day Planner', 'Intro', '- 10:00 - 11:00 B', '```', '- 12:00 code', '```', '## Later', '- 09:00 - 09:30 A', '# Log', '- 15:00 no')
    assert.deepEqual(parseDay(text, H).map((b) => b.label), ['A', 'B'])
    assert.deepEqual(parseDay('- 10:00 x', H), [])
})

test('adding keeps the order of the day and the rest of the note', () => {
    let text = note('---', 'tags: daily', '---', 'Morning thoughts', '')
    text = addBlock(text, H, blockLine(600, 660, { text: 'Ten' }))
    assert.equal(text, note('---', 'tags: daily', '---', 'Morning thoughts', '', '## Day planner', '', '- [ ] 10:00 - 11:00 Ten', ''))
    text = addBlock(text, H, blockLine(840, 870, { text: 'Two' }))
    text = addBlock(text, H, blockLine(540, 570, { text: 'Nine' }))
    assert.deepEqual(text.split('\n').slice(6), ['', '- [ ] 09:00 - 09:30 Nine', '- [ ] 10:00 - 11:00 Ten', '- [ ] 14:00 - 14:30 Two', ''])

    assert.equal(addBlock('', H, '- 10:00 x'), '## Day planner\n\n- 10:00 x\n')
    // A template with an empty section, tight or spaced
    assert.equal(addBlock('## Day planner\n\n## Notes\n', H, '- 10:00 x'), '## Day planner\n\n- 10:00 x\n\n## Notes\n')
    assert.equal(addBlock('## Day planner\n## Notes', H, '- 10:00 x'), '## Day planner\n\n- 10:00 x\n\n## Notes')
    assert.equal(addBlock('## Day planner\r\n\r\n- 09:00 a\r\n', H, '- 10:00 x'), '## Day planner\r\n\r\n- 09:00 a\r\n- 10:00 x\r\n')
})

test('moving a block takes its notes along and leaves everything else alone', () => {
    const text = note('## Day planner', '- 09:00 - 10:00 A', '\t- bring notes', '  - 09:30 half', '- [ ] 1pm - 2pm B', 'Free text', '## Log')
    const [a, b] = parseDay(text, H)
    assert.equal(changeBlock(text, H, a, { start: at(9, 30), end: at(10, 30) }), text.replace('09:00 - 10:00 A', '09:30 - 10:30 A'))
    assert.equal(
        changeBlock(text, H, a, { start: at(15), end: at(16) }),
        note('## Day planner', '- [ ] 1pm - 2pm B', '- 15:00 - 16:00 A', '\t- bring notes', '  - 09:30 half', 'Free text', '## Log'),
    )
    // The way the time was written stays, and ticking does not touch it
    assert.ok(changeBlock(text, H, b, { end: at(14, 30) })?.includes('- [ ] 1:00 pm - 2:30 pm B'))
    assert.ok(changeBlock(text, H, b, { checked: true })?.includes('- [x] 1pm - 2pm B'))

    // Found again after lines were added above it; not guessed when its line changed
    const shifted = `New first line\n${text}`
    assert.ok(changeBlock(shifted, H, b, { text: 'C' })?.includes('- [ ] 1pm - 2pm C'))
    assert.equal(changeBlock(text.replace('2pm B', '2pm Z'), H, b, { text: 'C' }), null)

    const cut = removeBlock(text, a)
    assert.deepEqual(cut?.removed, ['- 09:00 - 10:00 A', '\t- bring notes', '  - 09:30 half'])
    assert.equal(insertBlock(cut!.text, H, cut!.removed), text)
})

test('free time, lengths and capacity', () => {
    const busy = [{ start: at(9), end: at(10) }, { start: at(10, 20), end: at(12) }, { start: at(11), end: at(11, 30) }]
    assert.equal(nextFree(busy, at(9, 10), 30), at(12))
    assert.equal(nextFree(busy, at(8, 20), 30), at(8, 30))
    assert.equal(nextFree(busy, at(8, 40), 30), at(12))
    assert.equal(nextFree([{ start: at(9), end: 1440 }], at(9), 30), null)
    assert.equal(covered(busy), 60 + 100)
    assert.equal(covered(busy, at(9, 30), at(11)), 30 + 40)
    assert.equal(minutesFor(1, 25, 5), 30)
    assert.equal(minutesFor(3, 25, 5), 90)
    assert.equal(minutesFor(0, 50, 10), 60)
    assert.equal(pomodorosIn(90, 25, 5), 3)
    assert.equal(pomodorosIn(15, 25, 5), 0)
})

test('overlapping blocks share the width, others take all of it', () => {
    const b = (start: number, end: number) => ({ start, end })
    const placed = layout([b(0, 60), b(30, 90), b(60, 120), b(120, 150)])
    assert.deepEqual(placed.map((p) => [p.column, p.columns]), [[0, 2], [1, 2], [0, 2], [0, 1]])
})

test('a session keeps a block when they mostly overlap', () => {
    const block = { start: 600, end: 690 }
    assert.ok(keeps(block, { start: 605, end: 630 }))
    assert.ok(keeps(block, { start: 590, end: 615 }))
    assert.ok(!keeps(block, { start: 580, end: 605 }))
    assert.ok(!keeps(block, { start: 690, end: 715 }))
    // A long hyperfocus covers a short block
    assert.ok(keeps({ start: 600, end: 630 }, { start: 540, end: 720 }))
})
