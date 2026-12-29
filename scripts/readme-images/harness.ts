/**
 * Browser entry: mounts the plugin's REAL Svelte components against sample data
 * (no Obsidian needed) so they can be screenshotted for the README.
 * Scene is chosen with ?scene=…&tab=…&select=…
 */
import { mount } from 'svelte'
import { readable, writable } from 'svelte/store'
import TimerViewComponent from '../../src/TimerViewComponent.svelte'
import TasksComponent from '../../src/TasksComponent.svelte'
import { nestTasks } from '../../src/tasks/hierarchy'
import type { TaskItem, TaskGroup } from '../../src/Tasks'
import { addDays, today } from '../../src/tasks/dates'
import { settings, todayBlocks } from '../../src/stores'
import STYLES_CSS from '../../styles.css'
import ForestComponent from '../../src/forest/ForestComponent.svelte'
import { activePlantStore, gamificationStore, setPlugin, viewedIsland } from '../../src/stores'
import { getBuilding } from '../../src/assets/floraCatalog'
import { upgradeCost, xpForLevel } from '../../src/services/Progression'
import type { PlacedHomesteadItem, RewardEvent } from '../../src/types/forest'
import { SCENE_CSS } from '../../src/render/sceneCss'
import { village } from './sample-data'
import { mountBoard } from './board-scene'
import { mountPlan } from './plan-scene'
import { MARKETING_SCENES, NO_TASKS, NO_TRACKER, mountMarketing } from './marketing'

// main.ts injects this once for every view in the real plugin
document.head.appendChild(Object.assign(document.createElement('style'), { textContent: SCENE_CSS }))

const q = new URLSearchParams(location.search)
const scene = q.get('scene') || 'sidebar'
// ?player=mid → a level-6 player, to show locked / affordable / owned states in the market
const mid = q.get('player') === 'mid'
const g = mid
    ? village({
          xp: xpForLevel(6) + 120, sunlight: 520, coins: 58, streak: { current: 6, longest: 9, lastCheckInDate: '', shieldMonth: '', shieldsUsed: 0 },
          unlockedSpecies: ['classic_pine', 'sunflower', 'ancient_oak', 'lavender'],
          unlockedBuildings: ['campfire', 'stone_well', 'lantern', 'bench', 'gazebo', 'cabin', 'hamlet_signpost'],
          charter: { rank: 1, met: ['stay_trees', 'stay_streak'], reachedOn: {} },
          friendship: { hollis: 1 },
          requests: [],
      })
    : village()
gamificationStore.set(g)
// ?islands=none: before the first sighting; ?islands=sighted: one island waiting to be charted
if (q.get('islands') === 'none') gamificationStore.update((d) => ({ ...d, xp: 60, islands: [], homestead: d.homestead.filter((i) => !i.island) }))
if (q.get('islands') === 'sighted') {
    gamificationStore.update((d) => ({
        ...d, homestead: d.homestead.filter((i) => !i.island),
        islands: [{ id: 'isle_1', index: 1, name: '', biome: 'coral_lagoon', focus: null, bridge: 0, sightedOn: '', minutes: 0, level: 0, notes: 0, notesMark: 0 }],
    }))
}
// ?isle=isle_1 opens the village tab on that island
if (q.get('isle')) viewedIsland.set(q.get('isle'))

const rewardEvents = writable<RewardEvent[]>([])
setPlugin({
    app: { workspace: {} },
    forestEngine: {
        rewardEvents,
        dismissReward() {},
        selectSpecies() {},
        harvestCrops() { return [] },
        plantCrop() { return true },
        declineRequest() {},
        chooseHeartTree() { return true },
        tendHeartTree() { return true },
        toggleOrnament() { return true },
        collectPickups() { return [] },
        refreshIslandLibraries() {},
        vaultIndex() { return { tags: ['#thesis', '#reading', '#deep-work', '#health'], folders: ['Projects', 'Projects/Thesis', 'Journal', 'Areas/Health'] } },
        suggestIslandFocus() {
            return [
                { focus: { kind: 'tag', value: '#deep-work' }, label: '#deep-work', minutes: 310, notes: 6 },
                { focus: { kind: 'folder', value: 'Areas/Health' }, label: 'Areas/Health', minutes: 95, notes: 41 },
                { focus: { kind: 'tag', value: '#language' }, label: '#language', minutes: 0, notes: 23 },
            ]
        },
        chartIsland() { return true },
        renameIsland() {},
        confettiEngine: { attach() {}, detach() {}, destroy() {} },
        getUpgradeInfo(item: PlacedHomesteadItem) {
            if (item.itemType === 'tree') return { sunlight: 40 * item.level, coins: 4 * item.level, maxed: item.level >= 3 }
            const b = getBuilding(item.itemId)!
            return { ...upgradeCost(b, item.level), maxed: item.level >= b.maxLevel }
        },
    },
} as any)

const harvest: RewardEvent = {
    id: 'h1', kind: 'harvest', at: 0, title: 'Cherry Blossom fully grown', subtitle: 'Write chapter 3 draft',
    speciesId: 'sakura', sunlight: 84, coins: 7, xp: 74,
    lines: [
        { label: '25m of focus', sunlight: 30, coins: 2, xp: 25 },
        { label: '🔥 23-day streak +20%', sunlight: 6 },
        { label: '🏡 Cozy Cabin +25%', sunlight: 8 },
        { label: '🌅 First tree of the day', xp: 10 },
        { label: '🎯 Daily goal reached (4)', sunlight: 40, coins: 5, xp: 20 },
        { label: '🌱 Cherry Blossom sapling added to your village inventory' },
    ],
}
const rank: RewardEvent = {
    id: 'r1', kind: 'rank', at: 0, title: 'Chapter 4 complete: Lamps along the lane', subtitle: 'A clock that keeps the hours you have put in.',
    rank: 'Town', buildingId: 'clock_tower', sunlight: 400, coins: 50, xp: 200,
    lines: [
        { label: '📜 Town · Lamps along the lane', sunlight: 400, coins: 50, xp: 200 },
        { label: '🏛️ Clock Tower is waiting in your inventory' },
    ],
}
const request: RewardEvent = {
    id: 'q1', kind: 'request', at: 0, title: 'Thank you, from Maren', subtitle: 'Grow a Weeping Willow', residentId: 'maren',
    sunlight: 40, coins: 6, xp: 25,
    lines: [
        { label: 'Grow a Weeping Willow', sunlight: 40, coins: 6, xp: 25 },
        { label: '♥♥♡♡♡ with Maren' },
    ],
}
const levelup: RewardEvent = {
    id: 'l1', kind: 'levelup', at: 0, title: 'Level 14', subtitle: 'Now unlocked', levelUp: 14,
    sunlight: 350, coins: 42, xp: 0,
    lines: [{ label: '🌳 Celestial Gold Tree in the nursery' }, { label: '🧭 Land expansion to 8×8' }],
}

// Chrome's CSS animations ignore virtual time; settle entrance animations for still captures.
if (q.get('settle')) document.head.appendChild(Object.assign(document.createElement('style'), { textContent: '.pf-card *{animation-delay:0s!important;animation-duration:.001s!important}' }))

/** Obsidian's default light theme, near enough. */
const LIGHT_THEME = `:root{--background-primary:#fff;--background-primary-alt:#fafafa;--background-secondary:#f6f6f6;--background-secondary-alt:#e3e3e3;
--background-modifier-border:#e0e0e0;--background-modifier-border-hover:#d4d4d4;--background-modifier-hover:rgba(0,0,0,.045);--background-modifier-form-field:#fff;
--text-normal:#222;--text-muted:#5c5c5c;--text-faint:#ababab;--text-accent:#8a5cf5;--interactive-normal:#fff;--interactive-accent:#8a5cf5;--interactive-accent-hover:#7b4ef0;
--color-red:#e93147;--color-orange:#ec7500;--color-yellow:#e0ac00;--color-green:#08b94e;--color-blue:#086ddd;--color-cyan:#00bfbc;--color-purple:#7852ee;--color-pink:#d53984}
button,input,select{color:var(--text-normal)} button{box-shadow:0 1px 2px rgba(0,0,0,.08),0 0 0 1px rgba(0,0,0,.06)} input{background:var(--background-modifier-form-field);border:1px solid var(--background-modifier-border)}`

const app = document.getElementById('app')!
const cloneTimer = (elapsed: number, running: boolean, inSession: boolean) => {
    const count = 25 * 60_000
    const left = count - elapsed
    const human = `${String(Math.floor(left / 60000)).padStart(2, '0')} : ${String(Math.floor((left % 60000) / 1000)).padStart(2, '0')}`
    return readable({ count, elapsed, running, inSession, mode: 'WORK', remained: { millis: left, human }, finished: false,
        // ?note=extend|checkin shows one of the timer's banners
        extendOffered: q.get('note') === 'extend', checkInPending: q.get('note') === 'checkin' } as any)
}

const SIDEBAR_CARDS: Record<string, RewardEvent> = { 'sidebar-reward': harvest, 'sidebar-levelup': levelup, 'sidebar-rank': rank, 'sidebar-request': request }

if (MARKETING_SCENES.includes(scene)) {
    document.head.appendChild(Object.assign(document.createElement('style'), { textContent: STYLES_CSS }))
    mountMarketing(scene, q, g, app)
} else if (scene === 'sidebar' || scene in SIDEBAR_CARDS) {
    const ratio = 0.62
    activePlantStore.set({ speciesId: 'sakura', startTime: 0, totalDurationMillis: 25 * 60000, currentStage: 'sapling', progressRatio: ratio, taskText: 'Write chapter 3 draft' })
    if (SIDEBAR_CARDS[scene]) { activePlantStore.set(null); rewardEvents.set([SIDEBAR_CARDS[scene]]) }
    const idle = scene !== 'sidebar'
    // The plugin's shared tokens, plus ?theme=light and ?mobile=1 (what Obsidian sets on a phone)
    document.head.appendChild(Object.assign(document.createElement('style'), { textContent: STYLES_CSS }))
    if (q.get('theme') === 'light') {
        document.body.classList.add('theme-light')
        document.head.appendChild(Object.assign(document.createElement('style'), { textContent: LIGHT_THEME }))
    }
    if (q.get('mobile') === '1') document.body.classList.add('is-mobile', 'is-phone')
    if (q.get('plan') === '1') {
        settings.update((s) => ({ ...s, timeBlocking: true }))
        const at = new Date().getHours() * 60 + new Date().getMinutes()
        todayBlocks.set([{ start: at - 20, end: at + 40, label: 'Draft the methods section', done: false } as any])
    }
    mount(TimerViewComponent, {
        target: app,
        props: { timer: cloneTimer(idle ? 0 : ratio * 25 * 60000, !idle, !idle) as any, tasks: NO_TASKS, tracker: NO_TRACKER, render: () => {} },
    })
} else if (scene === 'tasks') {
    mountTasks()
} else if (scene === 'board' || scene === 'plan') {
    document.head.appendChild(Object.assign(document.createElement('style'), { textContent: STYLES_CSS }))
    const light = q.get('theme') === 'light'
    document.body.classList.add(light ? 'theme-light' : 'theme-dark')
    if (light) document.head.appendChild(Object.assign(document.createElement('style'), { textContent: LIGHT_THEME }))
    // Obsidian's own styling for tags and links, which the cards' markdown uses
    document.head.appendChild(Object.assign(document.createElement('style'), {
        textContent: `a.tag{display:inline-block;padding:0 7px;border-radius:99px;text-decoration:none;color:var(--text-accent);background:color-mix(in srgb,var(--interactive-accent) 14%,transparent);line-height:1.5}
        a.internal-link{color:var(--text-accent);text-decoration:underline;text-decoration-color:color-mix(in srgb,var(--text-accent) 40%,transparent)}
        .pf-card .burst{animation-play-state:paused!important;animation-delay:-.7s!important}`,
    }))
    ;(HTMLElement.prototype as any).empty = function () { this.textContent = '' }
    rewardEvents.set([])
    if (scene === 'plan') {
        // Obsidian's modal, near enough
        document.head.appendChild(Object.assign(document.createElement('style'), {
            textContent: `.modal-container{position:fixed;inset:0;display:grid;place-items:center;background:rgba(0,0,0,.45);z-index:50}
            .modal{width:min(560px,92vw);padding:16px 20px 20px;border-radius:12px;background:var(--background-primary);border:1px solid var(--background-modifier-border)}
            .modal h3{margin:0 0 14px;font-size:1.15rem}.mod-cta{background:var(--interactive-accent)!important;color:var(--text-on-accent)!important}.mod-warning{color:var(--color-red)!important}`,
        }))
        mountPlan(app, q, g)
    } else mountBoard(app, q, g, rewardEvents)
} else {
    // The shared --pf-* tokens live in styles.css; ?theme=light as in the other scenes
    document.head.appendChild(Object.assign(document.createElement('style'), { textContent: STYLES_CSS }))
    if (q.get('theme') === 'light') {
        document.body.classList.add('theme-light')
        document.head.appendChild(Object.assign(document.createElement('style'), { textContent: LIGHT_THEME }))
    }
    const full = scene === 'homestead'
    if (scene === 'homestead') rewardEvents.set([])
    mount(ForestComponent, { target: app, props: { full, activeTab: (q.get('tab') as any) || 'village' } })
    const click = q.get('click')
    if (click) {
        requestAnimationFrame(() => setTimeout(() => {
            ;Array.from(document.querySelectorAll('button')).find((b) => b.textContent?.includes(click))?.click()
        }, 50))
    }
    // ?select=<item id> clicks that item in the village; ?select=heart picks the Heart Tree
    const select = q.get('select')
    if (select) {
        requestAnimationFrame(() => setTimeout(() => {
            const id = select === 'heart' ? g.heartTree?.itemId : g.homestead.find((i) => i.itemId === select)?.id
            document.querySelector(`[data-item="${id}"]`)?.dispatchEvent(new MouseEvent('click', { bubbles: true }))
        }, 50))
    }
}

/** The task panel, with a few notes of sample tasks. Edits apply to the sample data. */
function mountTasks() {
    document.head.appendChild(Object.assign(document.createElement('style'), { textContent: STYLES_CSS }))
    if (q.get('theme') === 'light') {
        document.head.appendChild(Object.assign(document.createElement('style'), {
            textContent: `:root{--background-primary:#fff;--background-primary-alt:#f5f6f8;--background-secondary:#f2f3f5;--background-secondary-alt:#e3e5e8;
            --background-modifier-border:#dcdde0;--background-modifier-hover:rgba(0,0,0,.05);--background-modifier-form-field:#fff;
            --text-normal:#222;--text-muted:#5c5c5c;--text-faint:#a0a0a0;--interactive-normal:#f2f3f5;--color-red:#e93147;--color-orange:#e9973f;--color-green:#08b94e;--color-blue:#086ddd}
            button,input,select{color:var(--text-normal)} input{background:var(--background-modifier-form-field);border:1px solid var(--background-modifier-border)}`,
        }))
    }
    if (q.get('mobile') === '1') document.body.classList.add('is-mobile', 'is-phone')
    // Obsidian adds these to every element
    ;(HTMLElement.prototype as any).empty = function () { this.textContent = '' }
    settings.update((s) => ({ ...s, enableTaskTracking: q.get('tracking') === '1' }))

    const D = (n: number) => addDays(today(), n)
    const item = (path: string, line: number, description: string, o: Partial<TaskItem> = {}): TaskItem => ({
        path, fileName: path.split('/').pop()!, text: '', name: description, status: ' ', blockLink: '', checked: false, done: '', due: '', created: '',
        cancelled: '', scheduled: '', start: '', description, priority: '', recurrence: '', expected: 0, actual: 0, tags: [], line, ...o,
    })
    const weekly = 'Journal/Weekly review.md', thesis = 'Projects/Thesis chapter 3.md', garden = 'Home/Garden plan.md'
    const data: Record<string, { name: string; tasks: TaskItem[] }> = {
        [weekly]: { name: 'Weekly review', tasks: [
            item(weekly, 4, 'Clear the inbox', { expected: 2, actual: 2, checked: true, status: 'x', due: D(-1) }),
            item(weekly, 5, 'Plan next week around the **deep work** blocks', { expected: 3, actual: 1, due: D(0) }),
            item(weekly, 6, 'Reply to the grant committee #admin', { due: D(-3), tags: ['#admin'] }),
            item(weekly, 7, 'Book dentist', { start: D(4) }),
            item(weekly, 8, 'Tidy the reading list'),
        ] },
        // The methods section is broken into steps: subtasks nested under it in the note
        [thesis]: { name: 'Thesis chapter 3', tasks: nestTasks([
            item(thesis, 2, 'Draft the methods section', { expected: 2, actual: 1, due: D(2), start: D(-5) }),
            item(thesis, 3, 'Sampling and participants', { expected: 1, actual: 2, checked: true, status: 'x' }),
            item(thesis, 4, 'Model specification', { expected: 2, actual: 1 }),
            item(thesis, 5, 'Robustness checks', { expected: 1 }),
            item(thesis, 6, 'Re-run the regression with the new dataset', { expected: 2, actual: 0, due: D(9) }),
            item(thesis, 7, 'Send figures to the co-author', { expected: 1, actual: 3, due: D(1) }),
        ], new Map([[2, -2], [3, 2], [4, 2], [5, 2], [6, -2], [7, -2]])) },
        [garden]: { name: 'Garden plan', tasks: [item(garden, 1, 'Order tulip bulbs', { start: D(30), due: D(45) })] },
    }
    const pinnedOnly = q.get('pins') === '2' ? [thesis, garden] : [thesis]
    const tracker = writable<any>({
        file: { path: weekly, name: 'Weekly review.md', basename: 'Weekly review' },
        pinned: pinnedOnly,
        // focus=sub: focused on one of the methods section's steps
        task: q.get('focus') === '0' ? undefined : (() => {
            const t = data[thesis].tasks[q.get('focus') === 'sub' ? 2 : 0]
            return { ...t, name: t.description, fileName: 'Thesis chapter 3.md' }
        })(),
    })
    const store = writable<{ groups: TaskGroup[]; list: TaskItem[] }>({ groups: [], list: [] })
    const publish = () => {
        let t: any; tracker.subscribe((v) => (t = v))()
        const order = [...(t.pinned.includes(weekly) ? [] : [weekly]), ...t.pinned]
        const groups: TaskGroup[] = order.map((path) => ({ path, name: data[path].name, current: path === weekly, pinned: t.pinned.includes(path), loading: false, tasks: data[path].tasks }))
        store.set({ groups, list: groups.flatMap((g) => g.tasks) })
    }
    publish()
    const tasks: any = {
        subscribe: store.subscribe,
        writer: { tasksPluginAvailable: () => q.get('tasksplugin') !== '0', editWithTasksPlugin: async () => true },
        async update(task: TaskItem, edits: any) {
            const target = data[task.path].tasks.find((x) => x.line === task.line)!
            if (edits.expected !== undefined) target.expected = edits.expected ?? 0
            if (edits.actual !== undefined) target.actual = edits.actual
            if (edits.start !== undefined) target.start = edits.start ?? ''
            if (edits.due !== undefined) target.due = edits.due ?? ''
            data[task.path].tasks = [...data[task.path].tasks]
            publish()
            return true
        },
    }
    const fake: any = {
        subscribe: tracker.subscribe,
        togglePinned(path: string) { tracker.update((t) => ({ ...t, pinned: t.pinned.includes(path) ? t.pinned.filter((p: string) => p !== path) : [...t.pinned, path] })); publish() },
        active(task: TaskItem) { tracker.update((t) => ({ ...t, task: { ...task } })) },
        clear() { tracker.update((t) => ({ ...t, task: undefined })) },
        setTaskName(name: string) { tracker.update((t) => ({ ...t, task: { ...t.task, name } })) },
        openNote() {}, openTask() {},
    }
    const render = (content: string, el: HTMLElement) => {
        const esc = content.replace(/&/g, '&amp;').replace(/</g, '&lt;')
        el.innerHTML = `<p>${esc.replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>').replace(/(#[\w-]+)/g, '<a style="color:var(--text-accent,#a99cf7)">$1</a>')}</p>`
    }
    mount(TasksComponent, { target: app, props: { tasks, tracker: fake, render } })

    // ?click=<css selector>[&nth=n] presses a control before the screenshot
    const sel = q.get('press')
    if (sel) {
        const nth = Number(q.get('nth') || 0)
        requestAnimationFrame(() => setTimeout(() => {
            ;(document.querySelectorAll(sel)[nth] as HTMLElement | undefined)?.click()
        }, 50))
    }
}
