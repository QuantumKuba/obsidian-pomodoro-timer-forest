import { test } from 'node:test'
import { strict as assert } from 'node:assert'
import { BoardView } from '../src/board/BoardView'
import { boardClock } from '../src/board/context'

const NOTE = ['---', 'kanban-plugin: board', '---', '', '## Doing', '', '- [ ] A [🍅:: 0/3]', '- [ ] B', ''].join('\n')

function makeView() {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const view = new BoardView({ app: { vault: { getConfig: () => undefined } } } as any, { getSettings: () => ({ taskFormat: 'TASKS' }), storageManager: { getGamification: () => ({}) } } as any)
    // Obsidian's TextFileView sets the data itself, then hands it to the view
    const load = (text: string) => {
        view.data = text
        view.setViewData(text)
    }
    return { view, load }
}

test('a board edit builds on changes made outside the view', () => {
    const { view, load } = makeView()
    let marked = 0
    view.requestSave = () => marked++
    load(NOTE)
    load(NOTE.replace('0/3', '1/3') + '- [ ] Synced\n')
    view.addCard(0, 'New')
    for (const part of ['[🍅:: 1/3]', '- [ ] Synced', '- [ ] New']) assert.ok(view.data.includes(part), part)
    assert.equal(marked, 1, 'Obsidian knows there is a change to merge')
})

test('saving a card keeps a pomodoro counted while it was edited, and its text when the card is gone', () => {
    const { view, load } = makeView()
    load(NOTE)
    const [card] = view.getDoc().lanes[0].cards
    load(NOTE.replace('0/3', '1/3'))
    view.updateCard(card, card.text, 'A [🍅:: 0/3] #new')
    assert.ok(view.data.includes('- [ ] A [🍅:: 1/3] #new'))

    load(NOTE.replace('- [ ] A [🍅:: 0/3]\n', ''))
    view.updateCard(card, card.text, 'A, rewritten')
    assert.deepEqual(view.getDoc().lanes[0].cards.map((c) => c.text), ['B', 'A, rewritten'])
})

test('the clock on a card changes once a second, not with every frame of the timer', () => {
    const at = (elapsed: number) => boardClock({ hyperfocus: false, elapsed, count: 1_500_000, elapsedHuman: '', remained: { millis: 0, human: '24 : 58' } })
    assert.deepEqual(at(1016), at(1984))
    assert.notEqual(at(1984).ratio, at(2000).ratio)
})
