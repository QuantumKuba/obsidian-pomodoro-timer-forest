import { mock, test, type TestContext } from 'node:test'
import { strict as assert } from 'node:assert'
import { moment } from 'obsidian'
import { get } from 'svelte/store'
import { fakeApp } from '../scripts/readme-images/fake-app'
import BoardWatcher, { isBoardCache } from '../src/board/BoardWatcher'
import PlanService from '../src/plan/PlanService'
import TaskRewardWatcher from '../src/services/TaskRewardWatcher'
import { generateQuestBoard } from '../src/services/Progression'
import TaskTracker from '../src/TaskTracker'
import Tasks from '../src/Tasks'
import { settings, todayBlocks } from '../src/stores'
import { makeEngine } from './helpers'

// Noon on a Wednesday, whenever the tests run
mock.timers.enable({ apis: ['Date'], now: new Date(2026, 5, 10, 12, 0) })

const TODAY = '2026-06-10'
const YESTERDAY = '2026-06-09'
const TOMORROW = '2026-06-11'
const note = (date: string) => `Journal/${date}.md`
const BOARD = 'Projects/Thesis.md'
const board = (todo: string[], done: string[] = []) =>
    ['---', 'kanban-plugin: board', '---', '', '## To do', '', ...todo, '', '', '## Done', '', '**Complete**', ...done, '', ''].join('\n')
const wait = () => new Promise((r) => setTimeout(r, 10))

/** The plan with the real tracker, watchers and game engine, on a vault in memory. */
function setup(t: TestContext, notes: Record<string, string>, on = true) {
    const vault = fakeApp(notes, { folder: 'Journal' })
    Object.assign(globalThis, { app: vault.app, moment })
    settings.update((s) => ({ ...s, timeBlocking: on, planNotice: false }))
    const game = makeEngine()
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const plugin: any = {
        app: vault.app,
        registerEvent() {},
        getSettings: () => get(settings),
        storageManager: { getGamification: () => game.g, updateSettings: settings.update },
        forestEngine: game.engine,
        boards: () => vault.app.vault.getMarkdownFiles().filter((f: unknown) => isBoardCache(vault.app.metadataCache.getFileCache(f))),
    }
    plugin.tracker = new TaskTracker(plugin)
    plugin.tasks = new Tasks(plugin)
    plugin.taskRewards = new TaskRewardWatcher(plugin)
    plugin.boardWatcher = new BoardWatcher(plugin)
    const before = { listeners: vault.listeners(), reads: vault.reads() }
    const plan: PlanService = (plugin.plan = new PlanService(plugin))
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    ;(game.engine as any).plugin.plan = plan
    t.after(() => {
        plan.destroy()
        plugin.tasks.destroy()
        plugin.tracker.destroy()
    })
    return { vault, plugin, plan, game, before, today: () => get(todayBlocks) }
}

test('switched off it listens to nothing and reads nothing, and switching off cleans up', async (t) => {
    const { vault, before, today } = setup(t, { [note(TODAY)]: '## Day planner\n\n- [ ] 13:00 - 14:00 Lunch\n' }, false)
    await wait()
    assert.deepEqual({ listeners: vault.listeners(), reads: vault.reads() }, before)
    assert.deepEqual(today(), [])

    settings.update((s) => ({ ...s, timeBlocking: true }))
    await wait()
    assert.equal(today()[0].label, 'Lunch')
    settings.update((s) => ({ ...s, timeBlocking: false }))
    assert.equal(vault.listeners(), before.listeners)
    assert.deepEqual(today(), [])
})

test('planning a card links to it, creates the daily note, and follows the card', async (t) => {
    const { vault, plan, today } = setup(t, { [BOARD]: board(['- [ ] Draft the *methods* #writing', '- [ ] Send figures']) })
    const [draft] = await plan.candidates()
    assert.equal(draft.group, 'Thesis')
    assert.equal(await plan.add({ date: TODAY, start: 13 * 60, minutes: 90, task: draft.task }), true)

    const id = vault.text(BOARD)!.match(/#writing \^([\w-]+)/)?.[1]
    assert.ok(id, 'the card got a block id')
    assert.equal(vault.text(note(TODAY))!.trim(), `## Day planner\n\n- 13:00 - 14:30 [[Thesis#^${id}|Draft the methods]]`)
    assert.equal(today()[0].done, false)
    assert.equal(today()[0].group, 'Thesis')

    // Finished on the board, by hand
    await vault.type(BOARD, board(['- [ ] Send figures'], [`- [ ] Draft the *methods* #writing ^${id}`]))
    await wait()
    assert.equal(today()[0].done, true, 'a card in a done lane is done')
})

test('finishing a block finishes its card, and pays once', async (t) => {
    const { vault, plan, game, today } = setup(t, {
        [BOARD]: board(['- [ ] Draft ^d1', '- [ ] Send figures ^d2']),
        [note(TODAY)]: '## Day planner\n\n- 13:00 - 14:00 [[Thesis#^d1|Draft]]\n- [ ] 15:00 - 15:30 Call the landlord\n',
    })
    await wait()
    const plain = vault.text(note(TODAY))
    await plan.setDone(today()[0], true)
    await wait()
    assert.match(vault.text(BOARD)!, /\*\*Complete\*\*\n- \[x\] Draft \^d1/)
    assert.equal(vault.text(note(TODAY)), plain, 'nothing is ticked twice')
    assert.equal(today()[0].done, true)
    assert.equal(game.g.lifetimeStats.tasksCompleted, 1)

    // A block of its own pays like any other task, and not again when it is moved
    await plan.setDone(today()[1], true)
    await wait()
    assert.match(vault.text(note(TODAY))!, /- \[x\] 15:00 - 15:30 Call the landlord/)
    assert.equal(game.g.lifetimeStats.tasksCompleted, 2)
    await plan.setDone(today()[1], false)
    await plan.change(today()[1], { start: 16 * 60, end: 16 * 60 + 30 })
    await plan.setDone(today()[1], true)
    await wait()
    assert.match(vault.text(note(TODAY))!, /- \[x\] 16:00 - 16:30 Call the landlord/)
    assert.equal(game.g.lifetimeStats.tasksCompleted, 2)
})

test('moving a block to another day takes what is written under it along', async (t) => {
    const { vault, plan, today } = setup(t, {
        [note(TODAY)]: '# Wednesday\n\n## Day planner\n\n- [ ] 09:00 - 10:00 Review\n    - bring the figures\n- [ ] 11:00 - 11:30 Email\n\n## Notes\n\nkeep me\n',
    })
    await wait()
    assert.equal(await plan.change(today()[0], { start: 600, end: 660 }, TOMORROW), true)
    assert.equal(vault.text(note(TODAY)), '# Wednesday\n\n## Day planner\n\n- [ ] 11:00 - 11:30 Email\n\n## Notes\n\nkeep me\n')
    assert.equal(vault.text(note(TOMORROW))!.trim(), '## Day planner\n\n- [ ] 10:00 - 11:00 Review\n    - bring the figures')
})

test('a block that changed in the note is not overwritten', async (t) => {
    const { vault, plan, today } = setup(t, { [note(TODAY)]: '## Day planner\n\n- [ ] 09:00 - 10:00 Review\n' })
    await wait()
    const [stale] = today()
    const edited = '## Day planner\n\n- [ ] 09:30 - 10:00 Review the draft\n'
    await vault.type(note(TODAY), edited)
    assert.equal(await plan.change(stale, { start: 600, end: 660 }), false)
    assert.equal(await plan.change(stale, {}, TOMORROW), false)
    assert.equal(vault.text(note(TODAY)), edited)
    assert.equal(vault.text(note(TOMORROW)), undefined)
})

test('unfinished blocks of the last planned day move to free times of today', async (t) => {
    const { vault, plan } = setup(t, {
        [BOARD]: board(['- [ ] Draft ^d1', '- [ ] Send figures ^d2'], ['- [x] Outline ^d3']),
        [note(YESTERDAY)]: [
            '## Day planner', '', '- 09:00 - 10:00 [[Thesis#^d1|Draft]]', '- 10:00 - 11:00 [[Thesis#^d2|Send figures]]', '- 11:00 - 12:00 [[Thesis#^d3|Outline]]',
            '- 12:00 - 13:00 Lunch', '- [ ] 14:00 - 14:30 Renew the passport', '',
        ].join('\n'),
        [note(TODAY)]: '## Day planner\n\n- 12:00 - 13:00 [[Thesis#^d1|Draft]]\n',
    })
    await wait()
    const left = await plan.leftovers()
    assert.deepEqual(left.map((b) => b.label), ['Send figures', 'Renew the passport'], 'not what is done, planned again, or cannot be done')
    assert.equal(await plan.carryOver(left), 2)
    assert.match(vault.text(note(TODAY))!, /- 13:00 - 14:00 \[\[Thesis#\^d2\|Send figures\]\]\n- \[ \] 14:00 - 14:30 Renew the passport/)
    assert.doesNotMatch(vault.text(note(YESTERDAY))!, /passport|figures/)
})

test('focus on a block while it is planned pays more, and counts each block once', async (t) => {
    const { plan, plugin, game, today } = setup(t, {
        [BOARD]: board(['- [ ] Draft ^d1', '- [ ] Send figures ^d2']),
        [note(TODAY)]: '## Day planner\n\n- 11:00 - 12:30 [[Thesis#^d1|Draft]]\n- 15:00 - 16:00 [[Thesis#^d2|Send figures]]\n',
    })
    await wait()
    const kept = () => game.events.filter((e) => e.lines?.some((l) => l.label.includes('Kept to your plan'))).length

    await plugin.tracker.active(today()[1].task)
    game.engine.completeSession(25, { notePath: BOARD })
    assert.equal(game.g.lifetimeStats.blocksKept || 0, 0, 'that block is for later')

    await plugin.tracker.active(today()[0].task)
    assert.equal(plan.isFocused(today()[0], plugin.tracker.task), true)
    game.engine.completeSession(25, { notePath: BOARD })
    assert.equal(kept(), 1)
    game.engine.completeSession(25, { notePath: BOARD })
    assert.equal(kept(), 2, 'every session in the block pays')
    assert.equal(game.g.lifetimeStats.blocksKept, 1, 'but it is one block')
})

test('the quest for planned blocks is only offered with time blocking on', () => {
    const kinds = (plan: boolean) => Array.from({ length: 60 }, (_, i) => generateQuestBoard(`2026-07-${i}`, 4, 25, { plan })).flatMap((b) => b.quests.map((q) => q.kind))
    assert.equal(kinds(false).includes('plan_block'), false)
    assert.equal(kinds(true).includes('plan_block'), true)
})
