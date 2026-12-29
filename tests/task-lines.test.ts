import { test } from 'node:test'
import { strict as assert } from 'node:assert'
import { ensureBlockIdLine, locateTaskLine } from '../src/TaskWriter'
import { editTaskLine, readPomodoros } from '../src/serializer/TaskLineEditor'

const task = (line: number, description: string, blockLink = '') => ({ line, description, blockLink })

test('a task is found by its block id after lines move', () => {
    const lines = ['# Today', '- [ ] Other', '- [ ] Write intro ^ab12']
    assert.equal(locateTaskLine(lines, task(0, 'Write intro', ' ^ab12'), 'TASKS'), 2)
})

test('without a block id, the matching description closest to the old line wins', () => {
    const lines = ['- [ ] Same', 'text', 'text', '- [ ] Same', '- [ ] Else']
    assert.equal(locateTaskLine(lines, task(4, 'Same'), 'TASKS'), 3)
    assert.equal(locateTaskLine(lines, task(1, 'Same'), 'TASKS'), 0)
    assert.equal(locateTaskLine(lines, task(1, 'Gone'), 'TASKS'), -1)
})

test('a block id goes on the task line where it is now, not where it was', () => {
    const lines = ['new line above', '- [ ] Write intro', '- [ ] Other']
    const id = ensureBlockIdLine(lines, task(0, 'Write intro'), 'TASKS', ' ^new1')
    assert.equal(id, ' ^new1')
    assert.deepEqual(lines, ['new line above', '- [ ] Write intro ^new1', '- [ ] Other'])
})

test('a task that already has a block id keeps it, and Windows line endings survive', () => {
    const lines = ['- [ ] Write intro ^old9\r', '- [ ] Other\r']
    assert.equal(ensureBlockIdLine(lines, task(0, 'Write intro'), 'TASKS', ' ^new1'), ' ^old9')
    assert.deepEqual(lines, ['- [ ] Write intro ^old9\r', '- [ ] Other\r'])

    const crlf = ['- [ ] Write intro\r']
    ensureBlockIdLine(crlf, task(0, 'Write intro'), 'TASKS', ' ^new1')
    assert.deepEqual(crlf, ['- [ ] Write intro ^new1\r'])
    // Run again: still one id
    ensureBlockIdLine(crlf, task(0, 'Write intro'), 'TASKS', ' ^new2')
    assert.deepEqual(crlf, ['- [ ] Write intro ^new1\r'])
})

test('a missing task leaves the note alone', () => {
    const lines = ['- [ ] Other']
    assert.equal(ensureBlockIdLine(lines, task(0, 'Gone'), 'TASKS', ' ^new1'), '')
    assert.deepEqual(lines, ['- [ ] Other'])
})

for (const format of ['TASKS', 'DATAVIEW'] as const) {
    test(`pomodoro counts round-trip and keep the rest of the line (${format})`, () => {
        const line = '- [ ] Write intro #essay ^ab12'
        const once = editTaskLine(line, { expected: 3, actual: 1 }, format)
        assert.deepEqual(readPomodoros(once, format), { actual: 1, expected: 3 })
        const twice = editTaskLine(once, { actual: 2 }, format)
        assert.deepEqual(readPomodoros(twice, format), { actual: 2, expected: 3 })
        assert.ok(twice.includes('#essay'))
        assert.ok(twice.endsWith(' ^ab12'))
        assert.ok(editTaskLine(line + '\r', { actual: 1 }, format).endsWith('\r'))
    })
}

test('tasks with Kanban dates are found, and their pomodoros counted in place', () => {
    assert.equal(locateTaskLine(['- [ ] Else', '- [ ] Write @{2026-12-30} @@{14:00}'], task(0, 'Write'), 'TASKS'), 1)
    const line = '- [ ] Plan [🍅:: 2/4] @{2026-12-30} ^cd34'
    assert.deepEqual(readPomodoros(line, 'TASKS'), { actual: 2, expected: 4 })
    assert.equal(editTaskLine(line, { actual: 3 }, 'TASKS'), '- [ ] Plan [🍅:: 3/4] @{2026-12-30} ^cd34')
})
