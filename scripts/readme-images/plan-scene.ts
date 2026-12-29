/**
 * The day plan on sample notes, for screenshots and for driving it in a browser. The real plan
 * service, tracker and board view run on an in-memory vault, so every change goes through the
 * real code; `window.__plan` has the notes' text.
 *   ?board=1 puts a board next to it, ?mobile=1 is a phone, ?off=1 has the setting off,
 *   ?daily=0 has no daily notes, ?empty=1 has nothing planned, ?press=<selector>&nth= clicks something.
 */
import { mount } from 'svelte'
import { get, writable } from 'svelte/store'
import { moment, Platform } from 'obsidian'
import BoardApp from '../../src/board/BoardApp.svelte'
import { BoardView } from '../../src/board/BoardView'
import PlanApp from '../../src/plan/PlanApp.svelte'
import PlanService from '../../src/plan/PlanService'
import TaskTracker from '../../src/TaskTracker'
import Tasks from '../../src/Tasks'
import { isBoardCache } from '../../src/board/BoardWatcher'
import { gamificationStore, settings } from '../../src/stores'
import { addDays, dateKey } from '../../src/services/Progression'
import type { GamificationData, PlantedTree } from '../../src/types/forest'
import { SAMPLE_BOARD } from './board-scene'
import { fakeApp } from './fake-app'

const D = (n: number) => addDays(dateKey(), n)
const BOARD = 'Projects/Website relaunch.md'
const THESIS = 'Projects/Thesis.md'

const sampleNotes = (): Record<string, string> => ({
    [BOARD]: SAMPLE_BOARD(),
    [THESIS]: [
        '---', 'kanban-plugin: board', 'project: Thesis', 'tags: [thesis]', '---', '',
        '## To do', '', '- [ ] Re-run the regression with the new dataset [🍅:: 0/2]', '- [ ] Send figures to the co-author', '',
        '## Doing', '', '- [ ] Draft the methods section [🍅:: 2/5] ^meth', '', '## Done', '', '- [x] Outline chapter 3 ^out3', '',
    ].join('\n'),
    [`Journal/${D(0)}.md`]: [
        '# Monday', '', 'Slept well.', '', '## Day planner', '',
        '- 08:30 - 09:00 [[Thesis#^out3|Outline chapter 3]]',
        '- 09:00 - 10:30 [[Thesis#^meth|Draft the methods section]]',
        '\t- start with sampling',
        '- [x] 10:30 - 10:45 Coffee with Ana',
        '- 11:30 - 13:00 [[Website relaunch#^onb1|Design the new onboarding flow]]',
        '- [ ] 13:00 - 13:45 Lunch and a walk',
        '- 14:00 - 15:00 [[Website relaunch#^a11y|Accessibility pass on checkout]]',
        '- [ ] 14:30 - 15:00 Call the landlord',
        '', '## Notes', '',
    ].join('\n'),
    [`Journal/${D(-1)}.md`]: ['## Day planner', '', '- [ ] 16:00 - 16:30 Renew the passport', '- 10:00 - 11:00 [[Website relaunch#^abt1|Rewrite the About page]]', ''].join('\n'),
    [`Journal/${D(1)}.md`]: ['## Day planner', '', '- 09:00 - 11:00 [[Thesis#^meth|Draft the methods section]]', '- [ ] 12:30 - 13:00 Dentist', ''].join('\n'),
    [`Journal/${D(3)}.md`]: ['## Day planner', '', '- 10:00 - 12:00 [[Website relaunch#^stg1|Set up staging deploys]]', ''].join('\n'),
})

const grown = (id: string, hour: number, minute: number, notePath: string, speciesId: string): PlantedTree => {
    const at = new Date()
    at.setHours(hour, minute, 0, 0)
    return { id, speciesId, plantedAt: at.toISOString(), durationMinutes: 25, status: 'mature', notePath } as PlantedTree
}

export function mountPlan(target: HTMLElement, q: URLSearchParams, g: GamificationData) {
    if (q.get('mobile') === '1') {
        document.body.classList.add('is-mobile', 'is-phone')
        Object.assign(Platform, { isMobile: true, isPhone: true, isDesktop: false })
    }
    const vault = fakeApp(q.get('empty') === '1' ? { [BOARD]: SAMPLE_BOARD() } : sampleNotes(), q.get('daily') === '0' ? null : { folder: 'Journal' })
    // The daily notes library reads both from the window
    Object.assign(window, { app: vault.app, moment })
    settings.update((s) => ({ ...s, timeBlocking: q.get('off') !== '1' }))
    gamificationStore.set({
        ...g,
        islands: (g.islands ?? []).map((i, n) => (n === 0 ? { ...i, focus: { kind: 'tag', value: '#thesis' } } : i)),
        dailyLogs: {
            ...g.dailyLogs,
            [D(0)]: { date: D(0), trees: [grown('a', 9, 28, THESIS, 'sakura'), grown('b', 9, 58, THESIS, 'classic_pine'), grown('c', 11, 57, BOARD, 'willow')], totalMinutes: 75, completedPomodoros: 3 },
        },
    })

    const timerState = writable<any>({ count: 25 * 60_000, elapsed: 0, running: false, inSession: false, mode: 'WORK', workLen: 25, breakLen: 5, remained: { millis: 0, human: '25 : 00' } })
    const plugin: any = {
        app: vault.app,
        ready: Promise.resolve(),
        registerEvent() {},
        getSettings: () => get(settings),
        storageManager: { getGamification: () => get(gamificationStore), updateSettings: (fn: any) => settings.update(fn) },
        forestEngine: { rewardEvents: writable([]), dismissReward() {}, setLaneRole() {} },
        boardOpening: { openInKanban() {}, openAsMarkdown() {} },
        boardWatcher: { observe() {}, prime: async () => {}, isBoard: (f: any) => isBoardCache(vault.app.metadataCache.getFileCache(f)) },
        boards: () => vault.app.vault.getMarkdownFiles().filter((f: any) => isBoardCache(vault.app.metadataCache.getFileCache(f))),
        timer: {
            subscribe: timerState.subscribe,
            toggleTimer: () => timerState.update((t) => ({ ...t, running: !t.running })),
            forgetTaskDone() {},
            alert() {},
        },
        focusOn: async (task: any) => {
            await plugin.tracker.active(task)
            timerState.update((t) => ({ ...t, running: true, inSession: true }))
        },
        startFocus: () => timerState.update((t) => ({ ...t, running: true, inSession: true })),
    }
    plugin.tracker = new TaskTracker(plugin)
    plugin.tasks = new Tasks(plugin)
    plugin.plan = new PlanService(plugin)

    if (q.get('board') === '1') {
        target.style.display = 'grid'
        target.style.gridTemplateColumns = 'minmax(0,1fr) 340px'
        const [left, right] = [0, 1].map(() => target.appendChild(document.createElement('div')))
        for (const el of [left, right]) el.style.cssText = 'min-width:0;height:100vh;overflow:hidden'
        const view = new BoardView({ app: vault.app } as any, plugin)
        ;(view as any).file = vault.app.vault.getAbstractFileByPath(BOARD)
        ;(view as any).save = () => vault.app.vault.process((view as any).file, () => view.getViewData())
        view.setViewData(vault.text(BOARD)!)
        mount(BoardApp, { target: left, props: { view } })
        mount(PlanApp, { target: right, props: { plugin } })
    } else {
        mount(PlanApp, { target, props: { plugin } })
    }
    ;(window as any).__plan = { plugin, text: vault.text, today: `Journal/${D(0)}.md`, tomorrow: `Journal/${D(1)}.md`, yesterday: `Journal/${D(-1)}.md`, BOARD, THESIS, timer: timerState }

    const press = q.get('press')
    if (press) window.setTimeout(() => (document.querySelectorAll(press)[Number(q.get('nth') || 0)] as HTMLElement | undefined)?.click(), 400)
}
