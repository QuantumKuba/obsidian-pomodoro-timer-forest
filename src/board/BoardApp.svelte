<script lang="ts">
import { onDestroy, onMount, tick } from 'svelte'
import { Menu, Notice, Platform } from 'obsidian'
import type { BoardView } from './BoardView'
import type { BoardCard, BoardLane } from './BoardModel'
import { cardDone, laneRole, setCardBlockId } from './BoardModel'
import { CardDragger, type CardPlace } from './dnd'
import { panLanes } from './pan'
import { lanesInView, stepFrom } from './lanes'
import { hoverDay, planDrag } from '../plan/drag'
import { minutesFor } from '../plan/PlanModel'
import { boardUsesKanbanDates, cardDueDate, kanbanPluginEnabled, newBlockId } from './cards'
import { boardClock, showMenu, type BoardContext, type FocusInfo } from './context'
import Lane from './Lane.svelte'
import FocusPill from './FocusPill.svelte'
import BoardStats from './BoardStats.svelte'
import RewardToasts from '../forest/RewardToasts.svelte'
import Icon from '../tasks/Icon.svelte'
import { coins, gamificationStore, levelInfo, settings, streak, todayLog } from '../stores'
import { ICONS } from '../assets/floraAssets'
import { BOARD_MILESTONES } from '../services/Progression'
import { islandName, focusRate } from '../services/Islands'
import { getSpecies } from '../assets/floraCatalog'
import { normalizeTag, rankTagSuggestions, type TagSuggestion } from './tags'
import type { RewardEvent } from '../types/forest'

export let view: BoardView

const doc = view.doc
const note = view.note
const timer = view.plugin.timer!
const tracker = view.plugin.tracker!
const engine = view.plugin.forestEngine

let root: HTMLDivElement
let lanesEl: HTMLDivElement
let tabsEl: HTMLElement
let query = ''
let searchEl: HTMLInputElement
let searchFocused = false
let searchSuggestIdx = 0
let showStats = false
let showDedicate = false
let projectDraft = ''
let dedicateTags: string[] = []
let dedicateTagInput = ''
let dedicateTagEl: HTMLInputElement
let dedicatePool: TagSuggestion[] = []
let dedicateSuggestIdx = 0
/** The card being edited. One object for as long as its editor is open, whatever happens to the card's key. */
let editing: { key: string } | null = null
let lanesBefore: BoardLane[] = []
let focus: FocusInfo | null = null
let addingLane = false
let laneDraft = ''
let laneInput: HTMLInputElement
let announcement = ''

/** A narrow pane (a phone, or a thin split) shows one lane at a time, with tabs to switch. */
const NARROW = 620
let narrow = Platform.isPhone
/** The lanes in view, first to last. */
let activeLane = 0
let lastLane = 0
/** True when the lanes do not all fit in the pane. */
let crowded = false
/** True when the lanes and the button after them do not. */
let scrolls = false
/** How far the lanes fade out at an edge that hides more of them, in px; 0 when none are hidden there. */
const FADE = 24
let fadeLeft = 0
let fadeRight = 0
let lanesWidth = 0
/** Where the lanes are heading, until they stop. */
let goal: number | null = null
let settled = 0

const ROLE_ICON = { backlog: 'circle-dashed', active: 'circle-half', done: 'check-circle' } as const

const dragger = new CardDragger(
    () => root,
    (from, to) => view.moveCard(from, to),
    // A day plan next to the board takes cards too
    {
        over: (key, el, y) => {
            const card = $settings.timeBlocking ? lanes.flatMap((l) => l.cards).find((c) => c.key === key) : undefined
            if (!card) return false
            return hoverDay(el, y, { label: card.meta.label, minutes: minutesFor(card.meta.expected - card.meta.actual, $settings.workLen, $settings.breakLen) })
        },
        drop: (key) => {
            const spot = $planDrag
            planDrag.set(null)
            if (!spot?.date) return
            const { date, start, minutes } = spot
            void view.cardTask(key).then((task) => task && view.plugin.plan?.add({ date, start, minutes, task }))
        },
        leave: () => planDrag.set(null),
    },
)
const drag = dragger.drag
const target = dragger.target
onDestroy(() => dragger.destroy())

onMount(() => {
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver((entries) => {
        const width = entries[0]?.contentRect.width ?? 0
        if (width <= 0 || narrow === width < NARROW) return
        // The lanes change width with it, so the same scroll offset would show other ones
        const lane = activeLane
        narrow = !narrow
        void tick().then(() => scrollLanesTo(laneEls()[lane] ?? null, 'instant'))
    })
    observer.observe(root)
    return () => observer.disconnect()
})

$: path = $note.path
$: memory = $gamificationStore.boards?.[path]
$: lanes = $doc.lanes
$: boardTags = $doc.tags
$: boardProject = $doc.project
$: dedicated = !!boardProject || boardTags.length > 0
$: matchingIslands = ($gamificationStore.islands ?? []).filter((isl) => isl.focus && focusRate(isl.focus, { tags: boardTags, notePath: path }) > 0)
$: boardSpecies = (() => {
    const unlocked = $gamificationStore.unlockedSpecies ?? []
    const maps = $gamificationStore.tagMappings ?? []
    for (const bt of boardTags) {
        const m = maps.find((x) => x.tag.toLowerCase() === bt.toLowerCase() && unlocked.includes(x.speciesId))
        if (m) return getSpecies(m.speciesId) ?? null
    }
    return null
})()
$: roles = lanes.map((l) => laneRole(l, memory?.laneRoles))
$: boardSettings = $doc.settings?.data
$: collapsedList = Array.isArray(boardSettings?.['list-collapse']) ? (boardSettings?.['list-collapse'] as boolean[]) : []
$: laneWidth = typeof boardSettings?.['lane-width'] === 'number' ? Math.max(220, Math.min(480, boardSettings['lane-width'] as number)) : 286
$: composeAtTop = String(boardSettings?.['new-card-insertion-method'] ?? '').startsWith('prepend')
$: kanbanDates = boardUsesKanbanDates($doc) || kanbanPluginEnabled(view.app)

$: counts = lanes.reduce(
    (acc, lane, i) => {
        for (const c of lane.cards) acc[cardDone(c, roles[i]) ? 'done' : roles[i] === 'active' ? 'active' : 'backlog']++
        return acc
    },
    { backlog: 0, active: 0, done: 0 },
)
$: total = counts.backlog + counts.active + counts.done
$: pct = total ? Math.round((counts.done / total) * 100) : 0
$: overLimit = lanes.filter((l) => l.maxItems > 0 && l.cards.length > l.maxItems).map((l) => l.title)
$: shipped = memory?.shipped ?? 0
$: nextMilestone = BOARD_MILESTONES.find((m) => m > shipped) ?? null

$: needle = query.trim().toLowerCase()
$: activeTagFilter = needle.startsWith('#') ? query.trim() : ''
$: matches = needle
    ? (c: BoardCard) => c.text.toLowerCase().includes(needle) || c.meta.tags.some((t) => t.toLowerCase().includes(needle))
    : null
$: matchedCount = matches ? lanes.reduce((n, l) => n + l.cards.filter(matches).length, 0) : total

$: boardCardTags = (() => {
    const map = new Map<string, { tag: string; count: number; branch: boolean }>()
    const bases = boardTags.map((t) => t.toLowerCase())
    for (const lane of lanes) {
        for (const c of lane.cards) {
            for (const t of c.meta.tags) {
                const key = t.toLowerCase()
                const cur = map.get(key)
                if (cur) cur.count++
                else map.set(key, { tag: t, count: 1, branch: bases.some((b) => key.startsWith(`${b}/`)) })
            }
        }
    }
    return [...map.values()].sort((a, b) => Number(b.branch) - Number(a.branch) || b.count - a.count || a.tag.localeCompare(b.tag))
})()

$: searchSuggestions = (() => {
    if (!searchFocused || !query.trim().startsWith('#')) return [] as string[]
    const q = query.trim().toLowerCase()
    const seen = new Set<string>()
    const out: string[] = []
    for (const item of [...boardCardTags.map((x) => x.tag), ...boardTags]) {
        const l = item.toLowerCase()
        if (seen.has(l) || !l.includes(q)) continue
        seen.add(l)
        out.push(item)
        if (out.length >= 6) break
    }
    return out
})()
$: if (searchSuggestIdx >= searchSuggestions.length) searchSuggestIdx = Math.max(0, searchSuggestions.length - 1)

$: dedicateSuggestions = (() => {
    if (!showDedicate) return [] as TagSuggestion[]
    return rankTagSuggestions(dedicateTagInput, dedicatePool, { boardTags: dedicateTags, exclude: dedicateTags, limit: 8 })
})()
$: if (dedicateSuggestIdx >= dedicateSuggestions.length) dedicateSuggestIdx = Math.max(0, dedicateSuggestions.length - 1)
$: islandChoices = ($gamificationStore.islands ?? []).filter((isl): isl is typeof isl & { focus: { kind: 'tag'; value: string } } => isl.focus?.kind === 'tag')
$: derivedProjectTag = (() => {
    const t = normalizeTag(projectDraft)
    if (!t || dedicateTags.some((x) => x.toLowerCase() === t.toLowerCase())) return ''
    return t
})()

// The card the timer is focused on, followed by its block id
$: task = $tracker.task
$: focusId = task && task.path === path ? task.blockLink.trim().replace(/^\^/, '') : ''
$: focusKey = focusId ? (lanes.flatMap((l) => l.cards).find((c) => c.blockId === focusId)?.key ?? null) : null
$: focusNow = focusKey
    ? ({
          running: $timer.running && $timer.mode === 'WORK',
          // During a break the card waits for its next focus session
          ...($timer.mode === 'WORK' ? boardClock($timer) : { time: `${$timer.workLen}:00`, ratio: 0 }),
      } as FocusInfo)
    : null
// The timer reports every frame: the lanes and cards hear of it only when what they show changes
$: if (focusNow?.time !== focus?.time || focusNow?.ratio !== focus?.ratio || focusNow?.running !== focus?.running) focus = focusNow

$: followEdited(lanes)

$: dueOf = (card: BoardCard) => cardDueDate(card.meta, boardSettings)

let ctx: BoardContext
$: ctx = {
    view,
    render: (text: string, el: HTMLElement) => view.renderMarkdown(text, el),
    staleDays: $settings.boardStaleDays ?? 5,
    filterTag: (tag: string) => {
        const clean = tag.trim()
        query = query.trim().toLowerCase() === clean.toLowerCase() ? '' : clean
    },
    edit,
    focusPlace: (place: CardPlace) => void focusPlace(place),
    cardMenu,
    toggleTimer: () => timer.toggleTimer(),
    announce: (message: string) => (announcement = message),
}

// Rewards for this board's cards rise from the card itself instead of a toast
let bursts: Record<string, { coins: number; xp: number }> = {}
const seen = new Set<string>()
const ownEvent = (e: RewardEvent) => !!path && !!e.ref && e.ref.startsWith(`${path}::`)
const unsubscribe = engine?.rewardEvents.subscribe((events) => {
    for (const e of events) {
        if (seen.has(e.id) || !ownEvent(e)) continue
        seen.add(e.id)
        const key = e.ref!.slice(path.length + 2)
        bursts = { ...bursts, [key]: { coins: e.coins, xp: e.xp } }
        window.setTimeout(() => {
            const { [key]: _gone, ...rest } = bursts
            bursts = rest
            engine?.dismissReward(e.id)
        }, 1900)
    }
})
onDestroy(() => unsubscribe?.())

/**
 * Keeps the open editor on its card when the note changes outside: without a block id, a card's
 * key is its text. A card with a new key in the same place is the same card.
 */
function followEdited(now: BoardLane[]) {
    const before = lanesBefore.flatMap((l) => l.cards)
    lanesBefore = now
    const key = editing?.key
    if (!editing || now.some((l) => l.cards.some((c) => c.key === key))) return
    const was = before.find((c) => c.key === key)
    const card = was && now[was.lane]?.cards[was.index]
    if (card && !before.some((c) => c.key === card.key)) editing.key = card.key
}

function edit(key: string) {
    // Closed from inside, the keyboard goes back to the card
    const closed = !key && root?.querySelector('.pf-editor:focus-within') ? lanes.flatMap((l) => l.cards).find((c) => c.key === editing?.key) : undefined
    editing = key ? { key } : null
    if (closed) void focusPlace(closed)
}

/** The card at this place, or the lane's last one when that card is gone. */
async function focusPlace({ lane, index }: CardPlace) {
    await tick()
    const cards = $doc.lanes[lane]?.cards ?? []
    const card = cards[Math.min(index, cards.length - 1)]
    if (card) root?.querySelector<HTMLElement>(`[data-card="${CSS.escape(card.key)}"]`)?.focus()
}

function cardMenu(card: BoardCard, e: MouseEvent | KeyboardEvent) {
    const done = card.lane >= 0 && cardDone(card, roles[card.lane])
    const menu = new Menu()
    if (!done) {
        menu.addItem((i) => i.setTitle('Focus and start the timer').setIcon('play').setSection('focus').onClick(() => void view.focusCard(card.key, true)))
        menu.addItem((i) => i.setTitle('Make it the next focus').setIcon('target').setSection('focus').onClick(() => void view.focusCard(card.key, false)))
        if ($settings.timeBlocking) menu.addItem((i) => i.setTitle('Plan a time…').setIcon('calendar-clock').setSection('focus').onClick(() => void planCard(card.key)))
    }
    menu.addItem((i) => i.setTitle('Edit').setIcon('pencil').setSection('card').onClick(() => edit(card.key)))
    menu.addItem((i) => i.setTitle('Duplicate').setIcon('copy').setSection('card').onClick(() => view.duplicateCard(card.key)))
    menu.addItem((i) =>
        i
            .setTitle(done ? 'Open again' : 'Finish')
            .setIcon(done ? 'rotate-ccw' : 'check-circle-2')
            .setSection('card')
            .onClick(() => view.toggleCard(card.key)),
    )
    const from = { lane: card.lane, index: card.index }
    if (card.index > 0) menu.addItem((i) => i.setTitle('Move up').setIcon('arrow-up').setSection('move').onClick(() => view.moveCard(from, { lane: card.lane, index: card.index - 1 })))
    if (card.index < (lanes[card.lane]?.cards.length ?? 0) - 1)
        menu.addItem((i) => i.setTitle('Move down').setIcon('arrow-down').setSection('move').onClick(() => view.moveCard(from, { lane: card.lane, index: card.index + 1 })))
    lanes.forEach((lane, i) => {
        if (i === card.lane) return
        menu.addItem((item) =>
            item
                .setTitle(`Move to ${lane.title}`)
                .setIcon('arrow-right')
                .setSection('move')
                .onClick(() => view.moveCard({ lane: card.lane, index: card.index }, { lane: i, index: 0 })),
        )
    })
    menu.addItem((i) => i.setTitle('Branch into sub-board').setIcon('git-branch').setSection('note').onClick(() => void view.branchCardToBoard(card.key)))
    menu.addItem((i) => i.setTitle('Open in the note').setIcon('file-text').setSection('note').onClick(() => void view.openCardInNote(card.key, e)))
    menu.addItem((i) => i.setTitle('Copy link to card').setIcon('link').setSection('note').onClick(() => void copyLink(card)))
    menu.addItem((i) => i.setTitle('Archive').setIcon('archive').setSection('danger').onClick(() => view.archiveCard(card.key)))
    menu.addItem((i) => i.setTitle('Delete').setIcon('trash-2').setSection('danger').onClick(() => view.deleteCard(card.key)))
    showMenu(menu, e)
}

/** Asks when to work on the card, and puts it in the day plan. */
async function planCard(key: string) {
    const task = await view.cardTask(key)
    if (task) view.plugin.plan?.compose({ task })
}

/** A `[[note#^id]]` link to the card, giving it a block id when it has none. */
async function copyLink(card: BoardCard) {
    let id = card.blockId
    if (!id) {
        id = newBlockId($doc)
        view.edit((d) => {
            const c = d.lanes[card.lane]?.cards[card.index]
            return c && c.key === card.key ? setCardBlockId(d, c, id) : d.lines.join(d.eol)
        })
    }
    await navigator.clipboard.writeText(`[[${$note.name}#^${id}]]`)
    new Notice('Link to the card copied.')
}

function boardMenu(e: MouseEvent) {
    const menu = new Menu()
    menu.addItem((i) => i.setTitle('Dedicate to tag / project…').setIcon('tag').onClick(() => void openDedicate(true)))
    menu.addItem((i) => i.setTitle('Add a lane').setIcon('plus').onClick(() => void startLane()))
    menu.addItem((i) => i.setTitle('Archive finished cards').setIcon('archive').onClick(() => view.archiveFinished()))
    menu.addItem((i) => i.setTitle('Undo').setIcon('undo').setSection('history').onClick(() => view.undo()))
    menu.addItem((i) => i.setTitle('Redo').setIcon('redo').setSection('history').onClick(() => view.redo()))
    menu.addItem((i) => i.setTitle('Open as markdown').setIcon('file-text').setSection('open').onClick(() => void view.openAsMarkdown()))
    if (kanbanPluginEnabled(view.app)) {
        menu.addItem((i) =>
            i
                .setTitle('Open in the Kanban plugin')
                .setIcon('square-kanban')
                .setSection('open')
                .onClick(() => {
                    if (view.file) void view.plugin.boardOpening?.openInKanban(view.leaf, view.file)
                }),
        )
    }
    showMenu(menu, e)
}

async function startLane() {
    addingLane = true
    laneDraft = ''
    showStats = showStats && !narrow
    await tick()
    laneInput?.focus()
    if (narrow) scrollLanesTo(laneInput?.closest<HTMLElement>('.new-lane') ?? null)
    else laneInput?.scrollIntoView({ inline: 'end', block: 'nearest', behavior: glide() })
}

/** Adds the lane and, on a narrow board, shows it. */
async function addLane(title: string) {
    view.addLane(title)
    if (!narrow) return
    await tick()
    goToLane(lanes.length - 1)
}

function saveLane() {
    if (laneDraft.trim()) void addLane(laneDraft)
    laneDraft = ''
    addingLane = false
}

function onLaneKey(e: KeyboardEvent) {
    if (e.key === 'Enter') {
        e.preventDefault()
        if (laneDraft.trim()) {
            void addLane(laneDraft)
            laneDraft = ''
        } else addingLane = false
    } else if (e.key === 'Escape') {
        addingLane = false
    }
}

function showCard(blockId: string) {
    const card = lanes.flatMap((l) => l.cards).find((c) => c.blockId === blockId)
    if (!card) return
    if (narrow) goToLane(card.lane)
    const el = root?.querySelector(`[data-card="${CSS.escape(card.key)}"]`)
    el?.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: glide() })
}

function onSearchKey(e: KeyboardEvent) {
    if (searchSuggestions.length > 0) {
        if (e.key === 'ArrowDown') {
            e.preventDefault()
            searchSuggestIdx = (searchSuggestIdx + 1) % searchSuggestions.length
            return
        }
        if (e.key === 'ArrowUp') {
            e.preventDefault()
            searchSuggestIdx = (searchSuggestIdx - 1 + searchSuggestions.length) % searchSuggestions.length
            return
        }
        if (e.key === 'Enter' || e.key === 'Tab') {
            e.preventDefault()
            query = searchSuggestions[searchSuggestIdx]
            searchFocused = false
            return
        }
    }
    if (e.key === 'Escape') {
        query = ''
        searchFocused = false
        searchEl?.blur()
    }
}

async function openDedicate(forceOpen = false) {
    if (showDedicate && !forceOpen) {
        showDedicate = false
        return
    }
    projectDraft = boardProject
    dedicateTags = [...boardTags]
    dedicateTagInput = ''
    dedicatePool = view.getTagSuggestions()
    dedicateSuggestIdx = 0
    showDedicate = true
    await tick()
    dedicateTagEl?.focus()
}

function addDedicateTag(raw: string) {
    const tag = normalizeTag(raw)
    if (!tag) return
    if (!dedicateTags.some((t) => t.toLowerCase() === tag.toLowerCase())) {
        dedicateTags = [...dedicateTags, tag]
    }
    dedicateTagInput = ''
    dedicateSuggestIdx = 0
}

function removeDedicateTag(tag: string) {
    dedicateTags = dedicateTags.filter((t) => t.toLowerCase() !== tag.toLowerCase())
}

function saveDedication() {
    if (dedicateTagInput.trim()) addDedicateTag(dedicateTagInput)
    view.setDedication({ project: projectDraft.trim() || null, tags: dedicateTags })
    showDedicate = false
}

function clearDedication() {
    view.setDedication({ project: null, tags: [] })
    showDedicate = false
}

function onDedicateKey(e: KeyboardEvent) {
    if (e.isComposing) return
    const list = dedicateSuggestions
    if (list.length > 0 && dedicateTagInput.trim()) {
        if (e.key === 'ArrowDown') {
            e.preventDefault()
            dedicateSuggestIdx = (dedicateSuggestIdx + 1) % list.length
            return
        }
        if (e.key === 'ArrowUp') {
            e.preventDefault()
            dedicateSuggestIdx = (dedicateSuggestIdx - 1 + list.length) % list.length
            return
        }
        if (e.key === 'Tab') {
            e.preventDefault()
            addDedicateTag(list[dedicateSuggestIdx].tag)
            return
        }
    }
    if (e.key === 'Enter') {
        e.preventDefault()
        if (dedicateTagInput.trim()) {
            const exact = list.find((s) => s.tag.toLowerCase() === normalizeTag(dedicateTagInput).toLowerCase())
            if (exact) addDedicateTag(exact.tag)
            else if (list.length > 0 && dedicateTagInput.trim() === '#') addDedicateTag(list[dedicateSuggestIdx].tag)
            else addDedicateTag(dedicateTagInput)
        } else {
            saveDedication()
        }
    } else if (e.key === 'Escape') {
        e.preventDefault()
        showDedicate = false
    }
}

function setUpLanes() {
    view.addLane('To do')
    view.addLane('Doing')
    view.setLaneLimit(1, 3)
    view.addLane('Done')
    view.setLaneRole(2, 'done')
}

// ---------------------------------------------------------------------------
// Getting to the lanes that are out of view
// ---------------------------------------------------------------------------

/** The window the board is in, which may be a pop-out. */
const win = () => root?.ownerDocument.defaultView ?? window
const glide = (): ScrollBehavior => (win().matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth')
const laneEls = () => Array.from(lanesEl?.querySelectorAll<HTMLElement>('[data-lane]') ?? [])
const laneRects = () => laneEls().map((el) => el.getBoundingClientRect())
const lanePad = () => parseFloat(win().getComputedStyle(lanesEl).paddingLeft) || 0

/** Scrolls the lanes so this element starts at the left edge. */
function scrollLanesTo(el: HTMLElement | null, behavior = glide()) {
    if (!el || !lanesEl) return
    lanesEl.scrollTo({ left: lanesEl.scrollLeft + el.getBoundingClientRect().left - lanesEl.getBoundingClientRect().left - lanePad(), behavior })
}

function goToLane(index: number) {
    scrollLanesTo(laneEls()[index] ?? null)
    goal = index
    settle()
}

function stepLanes(dir: 1 | -1) {
    // Quick presses add up: each one starts from where the last is heading
    goToLane(stepFrom(laneRects(), goal ?? activeLane, dir, lanesEl.clientWidth - 2 * lanePad()))
}

function settle() {
    win().clearTimeout(settled)
    settled = win().setTimeout(() => (goal = null), 150)
}

/** Finds the lanes in view, and whether more are hidden at either edge. */
function syncLanes() {
    const box = lanesEl?.getBoundingClientRect()
    // Behind the statistics on a narrow board, the lanes have no size
    if (!box?.width) return
    const rects = laneRects()
    const end = rects[rects.length - 1]
    crowded = !!end && end.right - rects[0].left + lanePad() > box.width + 1
    scrolls = lanesEl.scrollWidth > lanesEl.clientWidth
    if (!end) return
    fadeLeft = Math.min(FADE, Math.max(0, Math.round(box.left - rects[0].left)))
    fadeRight = Math.min(FADE, Math.max(0, Math.round(end.right - box.right)))
    ;[activeLane, lastLane] = lanesInView(rects, box, lanePad())
}

/** Rolls a row of tabs or tags sideways, for a mouse. */
function rollStrip(e: WheelEvent) {
    if (!e.deltaX && !e.shiftKey && !e.ctrlKey && !e.metaKey) (e.currentTarget as HTMLElement).scrollLeft += e.deltaY
}

function onLanesScroll() {
    settle()
    syncLanes()
}

// Everything that can change how much room the lanes need or have
$: lanesFit = [lanes.length, collapsedList.join(), laneWidth, lanesWidth, narrow].join('|')
$: if (lanesFit) void tick().then(syncLanes)

// The tabs of the lanes in view stay in view as the lanes scroll, and after the last one the button that adds a lane
$: if (tabsEl) {
    const strip = tabsEl.getBoundingClientRect()
    const first = tabsEl.querySelector(`[data-lane-tab="${activeLane}"]`)?.getBoundingClientRect()
    const last = tabsEl.querySelector(lastLane === lanes.length - 1 ? '.add' : `[data-lane-tab="${lastLane}"]`)?.getBoundingClientRect()
    if (first && last) {
        const before = first.left - strip.left - 12
        const after = last.right - strip.right + 12
        if (before < 0 || after > 0) tabsEl.scrollTo({ left: tabsEl.scrollLeft + (before < 0 ? before : Math.min(before, after)), behavior: glide() })
    }
}
</script>

<div class="pf-board" class:narrow bind:this={root} style="--pf-lane-w:{laneWidth}px">
    <RewardToasts hide={ownEvent} />

    {#if !$doc.isBoard}
        <div class="setup">
            <Icon name="kanban" size={28} />
            <h2>Turn this note into a board</h2>
            <p>Three lanes to start with: To do, Doing (with a limit of three cards) and Done. The note stays plain markdown, so the Kanban plugin can open it too.</p>
            <button class="mod-cta" on:click={() => view.setUp()}>Set up the board</button>
        </div>
    {:else}
        <header class="board-head">
            <div class="head-row">
                <div class="title-row">
                    <h1 title={path}>{$note.name}</h1>
                    <button
                        class="dedicate-chip"
                        class:set={dedicated}
                        class:open={showDedicate}
                        aria-expanded={showDedicate}
                        title={dedicated
                            ? `Dedicated topic / project — focusing on any card here counts toward this too. ${Platform.isMobile ? 'Tap' : 'Click'} to edit.`
                            : 'Dedicate this board to a tag or project so every card inherits it'}
                        on:click={() => void openDedicate()}
                    >
                        {#if dedicated}
                            {#if boardProject}
                                <span class="proj-badge"><Icon name="folder" size={11} />{boardProject}</span>
                            {/if}
                            {#each boardTags as t (t)}
                                <span class="tag-badge">{t}</span>
                            {/each}
                            {#if matchingIslands.length > 0}
                                <span class="isle-badge" title="Builds {islandName(matchingIslands[0])}"><Icon name="map" size={11} />{islandName(matchingIslands[0])}</span>
                            {:else if boardSpecies}
                                <span class="flora-badge" title="Grows {boardSpecies.name}"><Icon name="sprout" size={11} />{boardSpecies.name}</span>
                            {/if}
                        {:else}
                            <Icon name="tag" size={12} />
                            <span class="dedicate-label">Dedicate</span>
                        {/if}
                    </button>
                </div>
                <div class="tools">
                    <div class="search-wrap">
                        <label class="search" class:on={!!query}>
                            <Icon name="search" size={13} />
                            <input
                                bind:this={searchEl}
                                bind:value={query}
                                type="text"
                                placeholder="Filter or #tag"
                                aria-label="Filter cards"
                                on:focus={() => (searchFocused = true)}
                                on:blur={() => window.setTimeout(() => (searchFocused = false), 120)}
                                on:keydown={onSearchKey}
                            />
                            {#if query}
                                <button class="clear" aria-label="Clear the filter" on:click={() => (query = '')}><Icon name="x" size={12} /></button>
                            {/if}
                        </label>
                        {#if searchSuggestions.length > 0}
                            <div class="search-suggest" role="listbox" aria-label="Filter by tag">
                                {#each searchSuggestions as tag, idx (tag)}
                                    <button
                                        type="button"
                                        role="option"
                                        aria-selected={idx === searchSuggestIdx}
                                        class="suggest-opt"
                                        class:active={idx === searchSuggestIdx}
                                        on:pointerdown|preventDefault
                                        on:click={() => {
                                            query = tag
                                            searchFocused = false
                                        }}
                                    >
                                        {tag}
                                    </button>
                                {/each}
                            </div>
                        {/if}
                    </div>
                    <button class="tool" class:on={showStats} aria-pressed={showStats} aria-label="Board statistics" on:click={() => (showStats = !showStats)}>
                        <Icon name="chart" size={15} />
                    </button>
                    <button class="tool" aria-label="Board options" on:click={boardMenu}>
                        <Icon name="more" size={15} />
                    </button>
                </div>
            </div>
            <div class="status-row">
                <!-- Leading: this board. Trailing: you, today, and the session running now -->
                <div class="summary">
                    <span class="counts">
                        <span><b>{counts.backlog}</b> to do</span>
                        <span class="sep" aria-hidden="true">·</span>
                        <span class:hot={counts.active > 0}><b>{counts.active}</b> in progress</span>
                        <span class="sep" aria-hidden="true">·</span>
                        <span><b>{counts.done}</b> finished</span>
                    </span>
                    {#if total > 0}
                        <div class="progress" title="{pct}% of the cards on the board are finished" aria-hidden="true">
                            <span class="seg done" style="flex-grow:{counts.done}"></span>
                            <span class="seg active" style="flex-grow:{counts.active}"></span>
                            <span class="seg backlog" style="flex-grow:{counts.backlog}"></span>
                        </div>
                        <span class="pct">{pct}%</span>
                    {/if}
                    {#if nextMilestone}
                        <span class="kpi milestone" title="Cards finished on this board, and the next milestone">
                            <Icon name="trophy" size={13} /><span><b>{shipped}</b>/{nextMilestone}</span>
                        </span>
                    {/if}
                </div>
                <div class="player">
                    <div class="today" title="Today, across all your boards and notes">
                        <span class="kpi"><Icon name="check-circle" size={13} /><b>{$todayLog.cardsCompleted ?? 0}</b> cards today</span>
                        <span class="kpi"><Icon name="clock" size={13} /><b>{$todayLog.totalMinutes}</b> min focus</span>
                    </div>
                    <div class="ledger">
                        <span class="lvl" title="{$levelInfo.title} · {$levelInfo.into}/{$levelInfo.needed} XP to level {$levelInfo.level + 1}">
                            <span class="lvl-num">{$levelInfo.level}</span>
                            <span class="xp"><span class="xp-fill" style="width:{Math.round($levelInfo.ratio * 100)}%"></span></span>
                        </span>
                        <span class="res" title="Coins">{@html ICONS.coin}<b>{$coins}</b></span>
                        <span class="res streak" class:lit={$streak.current > 0} title="Focus streak · longest {$streak.longest} days">{@html ICONS.flame}<b>{$streak.current}</b></span>
                    </div>
                    <div class="focus-slot">
                        <FocusPill {timer} {tracker} {path} onShowCard={showCard} compact={narrow} {boardTags} {boardProject} />
                    </div>
                </div>
            </div>
        </header>
        <p class="pf-sr-only" role="status" aria-live="polite">{announcement}</p>

        {#if showDedicate}
            <section class="dedicate-panel" aria-label="Board topic and project dedication">
                <div class="dedicate-head">
                    <div>
                        <strong>Dedicate board to a topic or project</strong>
                        <p class="dedicate-sub">Focusing on any card here also counts toward these tags, so individual cards can branch off with their own sub-tags.</p>
                    </div>
                    <button type="button" class="tool" aria-label="Close" on:click={() => (showDedicate = false)}><Icon name="x" size={14} /></button>
                </div>

                <div class="dedicate-grid">
                    <label class="dedicate-field">
                        <span>Project name <small>(optional)</small></span>
                        <input
                            type="text"
                            bind:value={projectDraft}
                            placeholder="e.g. Thesis, Website Relaunch…"
                            on:keydown={(e) => {
                                if (e.key === 'Enter') {
                                    e.preventDefault()
                                    saveDedication()
                                } else if (e.key === 'Escape') {
                                    showDedicate = false
                                }
                            }}
                        />
                    </label>
                    <div class="dedicate-field">
                        <span>Dedicated tags</span>
                        <div class="dedicate-tags-box">
                            {#each dedicateTags as t (t)}
                                <span class="d-tag">
                                    <span>{t}</span>
                                    <button type="button" aria-label="Remove {t}" on:click={() => removeDedicateTag(t)}><Icon name="x" size={10} /></button>
                                </span>
                            {/each}
                            <div class="d-input-wrap">
                                <input
                                    bind:this={dedicateTagEl}
                                    bind:value={dedicateTagInput}
                                    type="text"
                                    placeholder={dedicateTags.length ? 'Add another #tag…' : 'Type #tag to autocomplete…'}
                                    on:keydown={onDedicateKey}
                                />
                                {#if dedicateTagInput.trim() && dedicateSuggestions.length > 0}
                                    <div class="d-suggest" role="listbox">
                                        {#each dedicateSuggestions as s, idx (s.tag)}
                                            <button
                                                type="button"
                                                role="option"
                                                aria-selected={idx === dedicateSuggestIdx}
                                                class="d-suggest-item"
                                                class:active={idx === dedicateSuggestIdx}
                                                on:pointerdown|preventDefault
                                                on:click={() => addDedicateTag(s.tag)}
                                            >
                                                <span class="d-suggest-tag">{s.tag}</span>
                                                {#if s.hint}<span class="d-suggest-hint">{s.hint}</span>{/if}
                                            </button>
                                        {/each}
                                    </div>
                                {/if}
                            </div>
                            {#if dedicateTagInput.trim()}
                                <button type="button" class="d-add" on:click={() => addDedicateTag(dedicateTagInput)}>Add</button>
                            {/if}
                        </div>
                    </div>
                </div>

                {#if derivedProjectTag || islandChoices.length > 0 || dedicatePool.length > 0}
                    <div class="dedicate-picks">
                        {#if derivedProjectTag}
                            <button type="button" class="pick-chip accent" on:click={() => addDedicateTag(derivedProjectTag)}>
                                + Use {derivedProjectTag}
                            </button>
                        {/if}
                        {#each islandChoices as isl (isl.id)}
                            {@const active = dedicateTags.some((t) => t.toLowerCase() === isl.focus.value.toLowerCase())}
                            <button
                                type="button"
                                class="pick-chip"
                                class:on={active}
                                title="Link this board to {islandName(isl)}"
                                on:click={() => (active ? removeDedicateTag(isl.focus.value) : addDedicateTag(isl.focus.value))}
                            >
                                <Icon name="map" size={10} />{islandName(isl)} · {isl.focus.value}
                            </button>
                        {/each}
                        {#each dedicatePool.filter((s) => !s.sources.includes('island')).slice(0, 8) as s (s.tag)}
                            {@const active = dedicateTags.some((t) => t.toLowerCase() === s.tag.toLowerCase())}
                            {#if !active}
                                <button type="button" class="pick-chip" title={s.hint} on:click={() => addDedicateTag(s.tag)}>
                                    {s.tag}
                                </button>
                            {/if}
                        {/each}
                    </div>
                {/if}

                <div class="dedicate-actions">
                    {#if dedicated}
                        <button type="button" class="d-clear" on:click={clearDedication}>Clear dedication</button>
                    {/if}
                    <span class="spacer"></span>
                    <button type="button" on:click={() => (showDedicate = false)}>Cancel</button>
                    <button type="button" class="mod-cta" on:click={saveDedication}>Save dedication</button>
                </div>
            </section>
        {/if}

        <div class="strips">
            {#if boardCardTags.length > 0 && !(narrow && showStats)}
                <div class="tag-strip" role="toolbar" aria-label="Filter cards by tag" on:wheel={rollStrip}>
                    <button type="button" class="strip-pill" class:on={!needle} on:click={() => (query = '')}>
                        All <span class="strip-n">{total}</span>
                    </button>
                    {#each boardCardTags as item (item.tag)}
                        {@const on = needle === item.tag.toLowerCase()}
                        <button
                            type="button"
                            class="strip-pill"
                            class:on
                            class:branch={item.branch}
                            title={on ? 'Clear tag filter' : `Filter by ${item.tag}`}
                            on:click={() => ctx.filterTag(item.tag)}
                        >
                            {#if item.branch}<Icon name="git-branch" size={10} />{/if}
                            <span>{item.tag}</span>
                            <span class="strip-n">{item.count}</span>
                        </button>
                    {/each}
                </div>
            {/if}

            {#if lanes.length > 0 && (narrow ? !showStats : crowded)}
                <nav class="lane-nav" aria-label="Lanes">
                    <div class="lane-tabs" class:dragging={!!$drag} bind:this={tabsEl} on:wheel={rollStrip}>
                        {#each lanes as lane, i}
                            <button
                                class="tab {roles[i]}"
                                class:on={i >= activeLane && i <= lastLane}
                                class:drop={!!$drag && $target?.lane === i}
                                class:over={lane.maxItems > 0 && lane.cards.length > lane.maxItems}
                                data-lane-tab={i}
                                aria-label="{lane.title}, {lane.cards.length} cards"
                                aria-current={i === activeLane ? 'true' : undefined}
                                on:click={() => goToLane(i)}
                            >
                                <Icon name={ROLE_ICON[roles[i]]} size={12} />
                                <span class="tab-title">{lane.title}</span>
                                <span class="n">{lane.cards.length}</span>
                            </button>
                        {/each}
                        <button class="tab add" aria-label="Add a lane" on:click={startLane}><Icon name="plus" size={13} /></button>
                    </div>
                    <!-- On a phone a swipe does the same, and the tabs need the room. aria-disabled rather than disabled:
                         the keyboard focus stays on the button at the last lane -->
                    {#if crowded && !(narrow && Platform.isMobile)}
                        <div class="lane-steps">
                            <button class="tool" aria-label={narrow ? 'Previous lane' : 'Previous lanes'} aria-disabled={!fadeLeft} on:click={() => fadeLeft && stepLanes(-1)}><Icon name="chevron-left" size={16} /></button>
                            <button class="tool" aria-label={narrow ? 'Next lane' : 'Next lanes'} aria-disabled={!fadeRight} on:click={() => fadeRight && stepLanes(1)}><Icon name="chevron-right" size={16} /></button>
                        </div>
                    {/if}
                </nav>
            {/if}
        </div>

        {#if showStats}
            <!-- On a narrow board the statistics take the lanes' place until they are closed again -->
            <div class="stats-slot">
                <BoardStats {memory} {counts} {overLimit} {narrow} />
            </div>
        {/if}

        {#if lanes.length === 0}
            <div class="setup">
                <h2>An empty board</h2>
                <p>Lanes hold cards as they move from waiting, to in progress, to finished.</p>
                <div class="setup-actions">
                    <button class="mod-cta" on:click={setUpLanes}>Add To do, Doing and Done</button>
                    <button on:click={startLane}>Add a lane</button>
                </div>
            </div>
        {/if}

        <div
            class="pf-lanes"
            class:filtering={!!matches}
            class:empty={lanes.length === 0}
            class:hidden={narrow && showStats}
            class:crowded
            class:scrolls
            style:--fade-left="{fadeLeft}px"
            style:--fade-right="{fadeRight}px"
            bind:this={lanesEl}
            bind:clientWidth={lanesWidth}
            use:panLanes
            on:scroll={onLanesScroll}
        >
            {#each lanes as lane, i}
                <Lane
                    {lane}
                    role={roles[i]}
                    {ctx}
                    {dragger}
                    drag={$drag}
                    target={$target}
                    memory={memory?.cards ?? {}}
                    {dueOf}
                    {focusKey}
                    {focus}
                    {bursts}
                    {editing}
                    {matches}
                    collapsed={!!collapsedList[i]}
                    {composeAtTop}
                    {kanbanDates}
                    dateSettings={boardSettings}
                    {boardTags}
                    {activeTagFilter}
                    laneCount={lanes.length}
                />
            {/each}
            {#if addingLane}
                <div class="new-lane">
                    <input
                        bind:this={laneInput}
                        bind:value={laneDraft}
                        placeholder="Lane title"
                        aria-label="New lane title"
                        on:keydown={onLaneKey}
                        on:blur={saveLane}
                    />
                    <span class="hint">{Platform.isMobile ? 'Enter to add' : 'Enter to add · Esc to cancel'}</span>
                </div>
            {:else if lanes.length > 0}
                <button class="add-lane" on:click={startLane}><Icon name="plus" size={14} />Add a lane</button>
            {/if}
        </div>
        {#if matches}
            <p class="filter-note">Showing {matchedCount} of {total} cards matching “{query.trim()}”. Clear the filter to drag cards.</p>
        {/if}
    {/if}
</div>

<style>
.pf-board {
    --pf-lane-bg: color-mix(in srgb, var(--background-secondary) 82%, var(--background-primary));
    --pf-lane-border: color-mix(in srgb, var(--background-modifier-border) 70%, transparent);
    --pf-card-bg: var(--background-primary);
    --pf-card-done-bg: color-mix(in srgb, var(--background-primary) 55%, var(--background-secondary));
    --pf-card-border: color-mix(in srgb, var(--background-modifier-border) 85%, transparent);
    --pf-card-border-hover: var(--background-modifier-border-hover, var(--background-modifier-border));
    --pf-card-shadow: 0 1px 2px rgba(15, 23, 42, 0.05), 0 1px 1px rgba(15, 23, 42, 0.03);
    --pf-card-shadow-hover: 0 6px 16px -6px rgba(15, 23, 42, 0.16), 0 1px 2px rgba(15, 23, 42, 0.06);
    --pf-card-font: 0.86rem;
    position: relative;
    display: flex;
    flex-direction: column;
    width: 100%;
    height: 100%;
    min-width: 0;
    min-height: 0;
    overflow: hidden;
    color: var(--text-normal);
}
:global(.theme-dark) .pf-board {
    --pf-lane-bg: color-mix(in srgb, var(--background-secondary) 70%, var(--background-primary));
    --pf-card-bg: color-mix(in srgb, var(--background-primary) 40%, var(--background-modifier-hover, #2a2a2a));
    --pf-card-done-bg: color-mix(in srgb, var(--background-primary) 70%, var(--background-secondary));
    --pf-card-shadow: 0 1px 2px rgba(0, 0, 0, 0.35);
    --pf-card-shadow-hover: 0 8px 20px -8px rgba(0, 0, 0, 0.6), 0 1px 2px rgba(0, 0, 0, 0.4);
}

/* Two rows: the board's name and its tools, then the board's progress (leading) and yours (trailing) */
.board-head {
    display: flex;
    flex-direction: column;
    gap: var(--pf-space-2);
    min-width: 0;
    padding: 14px 16px 12px;
}
.head-row {
    display: flex;
    align-items: center;
    gap: var(--pf-space-3);
    width: 100%;
    min-width: 0;
}
.status-row {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: var(--pf-space-2) var(--pf-space-5);
    min-height: 40px;
}
.player {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: var(--pf-space-2) var(--pf-space-4);
    margin-left: auto;
}
.title-row {
    flex: 1;
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 6px 10px;
    min-width: 0;
}
h1 {
    min-width: 0;
    margin: 0;
    font-size: 1.32rem;
    font-weight: 720;
    letter-spacing: -0.012em;
    line-height: 1.2;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
}
.dedicate-chip {
    display: inline-flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 5px;
    height: auto;
    min-height: 26px;
    padding: 2px 10px 2px 9px;
    border-radius: var(--pf-radius-pill);
    border: 1px solid var(--pf-hairline);
    box-shadow: none;
    background: transparent;
    color: var(--text-muted);
    font-size: var(--pf-text-footnote);
    font-weight: 600;
    cursor: pointer;
    transition: border-color var(--pf-dur-fast), background-color var(--pf-dur-fast), color var(--pf-dur-fast);
}
.dedicate-chip:hover,
.dedicate-chip.open {
    border-color: var(--interactive-accent);
    color: var(--text-normal);
    background: color-mix(in srgb, var(--interactive-accent) 10%, transparent);
}
.dedicate-chip.set {
    border-color: color-mix(in srgb, var(--interactive-accent) 32%, var(--background-modifier-border));
    background: color-mix(in srgb, var(--interactive-accent) 8%, var(--pf-card-bg));
    color: var(--text-normal);
}
.proj-badge {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    font-weight: 650;
}
.tag-badge {
    color: var(--text-accent, var(--interactive-accent));
    font-weight: 650;
}
.isle-badge,
.flora-badge {
    display: inline-flex;
    align-items: center;
    gap: 3px;
    font-size: var(--pf-text-caption);
    color: var(--text-muted);
    font-weight: 500;
}
.summary {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 2px 6px;
    font-size: var(--pf-text-sub);
    color: var(--text-muted);
}
.counts {
    display: inline-flex;
    align-items: center;
    gap: 6px;
}
.summary b {
    font-weight: 700;
    color: var(--text-normal);
    font-variant-numeric: tabular-nums;
}
.summary .hot b {
    color: var(--interactive-accent);
}
.sep {
    color: var(--text-faint);
}
.progress {
    display: flex;
    gap: 2px;
    width: 120px;
    height: 6px;
    margin-left: 8px;
    border-radius: 99px;
    overflow: hidden;
}
.seg {
    flex-basis: 0;
    min-width: 0;
}
.seg.done {
    background: var(--color-green);
}
.seg.active {
    background: var(--interactive-accent);
}
.seg.backlog {
    background: var(--background-modifier-border);
}
.pct {
    font-size: 0.72rem;
    font-weight: 700;
    color: var(--text-muted);
    font-variant-numeric: tabular-nums;
}
.focus-slot {
    min-width: 0;
    max-width: 100%;
}

.today {
    display: flex;
    align-items: center;
    gap: 14px;
    flex-wrap: wrap;
}
.milestone {
    margin-left: var(--pf-space-3);
}
.kpi {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    font-size: var(--pf-text-footnote);
    color: var(--text-muted);
    white-space: nowrap;
}
.kpi b {
    color: var(--text-normal);
    font-variant-numeric: tabular-nums;
}
.kpi :global(.pf-icon) {
    color: var(--pf-text-tertiary);
}
.kpi.milestone :global(.pf-icon) {
    color: var(--color-yellow);
}
.ledger {
    display: flex;
    align-items: center;
    gap: 12px;
    padding-left: var(--pf-space-4);
    border-left: 1px solid var(--pf-hairline);
}
.lvl {
    display: inline-flex;
    align-items: center;
    gap: 6px;
}
.lvl-num {
    display: inline-grid;
    place-items: center;
    min-width: 20px;
    height: 20px;
    padding: 0 5px;
    border-radius: 6px;
    font-size: 0.7rem;
    font-weight: 800;
    color: var(--text-normal);
    background: var(--background-modifier-hover);
    border: 1px solid var(--background-modifier-border);
}
.xp {
    width: 46px;
    height: 4px;
    border-radius: 4px;
    background: var(--background-modifier-border);
    overflow: hidden;
}
.xp-fill {
    display: block;
    height: 100%;
    border-radius: 4px;
    background: var(--color-yellow);
}
.res {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    font-size: 0.76rem;
    font-variant-numeric: tabular-nums;
}
.res :global(svg) {
    width: 14px;
    height: 14px;
}
/* An unlit streak greys its flame only; the number stays readable */
.streak :global(svg) {
    filter: grayscale(1);
    opacity: 0.6;
}
.streak:not(.lit) b {
    color: var(--text-muted);
}
.streak.lit :global(svg) {
    filter: none;
    opacity: 1;
}
.tools {
    flex: none;
    display: flex;
    align-items: center;
    gap: 4px;
}
.search-wrap {
    position: relative;
}
.search {
    position: relative;
    display: flex;
    align-items: center;
    color: var(--pf-text-tertiary);
}
.search-suggest {
    position: absolute;
    left: 0;
    right: 0;
    top: calc(100% + 4px);
    z-index: 30;
    display: flex;
    flex-direction: column;
    padding: 4px;
    border-radius: 9px;
    background: var(--background-primary);
    border: 1px solid var(--background-modifier-border);
    box-shadow: 0 12px 28px -8px rgba(0, 0, 0, 0.28);
}
.suggest-opt {
    display: flex;
    align-items: center;
    width: 100%;
    height: auto;
    padding: 5px 8px;
    border: none;
    border-radius: 6px;
    box-shadow: none;
    background: transparent;
    color: var(--text-accent, var(--interactive-accent));
    font-size: 0.75rem;
    font-weight: 600;
    text-align: left;
    cursor: pointer;
}
.suggest-opt.active,
.suggest-opt:hover {
    background: color-mix(in srgb, var(--interactive-accent) 14%, transparent);
}
.search > :global(.pf-icon) {
    position: absolute;
    left: 9px;
    pointer-events: none;
}
.search input {
    width: 150px;
    height: 30px;
    padding: 0 24px 0 28px;
    border-radius: 9px;
    font-size: 0.78rem;
    transition: width 0.15s ease;
}
.search input:focus,
.search.on input {
    width: 200px;
}
.clear {
    position: absolute;
    right: 4px;
    display: inline-grid;
    place-items: center;
    width: 20px;
    height: 20px;
    padding: 0;
    border: none;
    box-shadow: none;
    background: transparent;
    color: var(--pf-text-tertiary);
    cursor: pointer;
}
.tool {
    display: inline-grid;
    place-items: center;
    width: 30px;
    height: 30px;
    padding: 0;
    border: none;
    border-radius: 9px;
    box-shadow: none;
    background: transparent;
    color: var(--text-muted);
    cursor: pointer;
}
.tool:hover {
    background: var(--background-modifier-hover);
    color: var(--text-normal);
}
.tool[aria-disabled='true'] {
    background: transparent;
    color: var(--text-faint);
    opacity: 0.5;
    cursor: default;
}
.tool.on {
    color: var(--interactive-accent);
    background: color-mix(in srgb, var(--interactive-accent) 12%, transparent);
}

.pf-lanes {
    flex: 1 1 auto;
    width: 100%;
    box-sizing: border-box;
    min-width: 0;
    min-height: 0;
    display: flex;
    align-items: flex-start;
    gap: 12px;
    padding: 6px 16px 18px;
    overflow-x: auto;
    overflow-y: hidden;
    overscroll-behavior-x: contain;
    scroll-padding: 0 16px;
    -webkit-overflow-scrolling: touch;
}
.pf-lanes > :global(*) {
    max-height: 100%;
}
.pf-lanes.empty {
    flex: 0 0 auto;
}
/* Lanes fade out at an edge that hides more of them; the scrollbar under them does not */
.pf-lanes.crowded {
    --fade: linear-gradient(to right, transparent, #000 var(--fade-left), #000 calc(100% - var(--fade-right)), transparent) top / 100% calc(100% - 12px) no-repeat, linear-gradient(#000, #000) bottom / 100% 12px no-repeat;
    -webkit-mask: var(--fade);
    mask: var(--fade);
}
/* A scrollbar that stays, for a mouse without a sideways wheel. Obsidian's own scrollbar-color, and the one macOS
   hides, would win over this one unless they are reset */
:global(body:not(.is-mobile)) .pf-lanes {
    scrollbar-width: auto;
    scrollbar-color: auto;
}
:global(body:not(.is-mobile)) .pf-lanes::-webkit-scrollbar {
    height: 12px;
}
/* Above Obsidian's status bar, which covers the corner of the pane */
:global(body:not(.is-mobile)) .pf-lanes.scrolls {
    margin-bottom: 26px;
    padding-bottom: 6px;
}
:global(body:not(.is-mobile)) .pf-lanes::-webkit-scrollbar-track {
    background: transparent;
}
:global(body:not(.is-mobile)) .pf-lanes::-webkit-scrollbar-thumb {
    border: 3px solid transparent;
    border-radius: 99px;
    background: var(--scrollbar-thumb-bg, var(--background-modifier-border)) padding-box;
}
:global(body:not(.is-mobile)) .pf-lanes::-webkit-scrollbar-thumb:hover,
:global(body:not(.is-mobile)) .pf-lanes::-webkit-scrollbar-thumb:active {
    background-color: var(--scrollbar-active-thumb-bg, var(--text-faint));
}
.add-lane {
    flex: none;
    display: inline-flex;
    align-items: center;
    gap: 6px;
    width: 180px;
    height: 44px;
    padding: 0 14px;
    border: 1px dashed var(--background-modifier-border);
    border-radius: 14px;
    box-shadow: none;
    background: transparent;
    color: var(--text-muted);
    font-size: 0.8rem;
    cursor: pointer;
}
.add-lane:hover {
    color: var(--text-normal);
    border-color: var(--background-modifier-border-hover, var(--text-faint));
    background: var(--pf-lane-bg);
}
.new-lane {
    flex: none;
    display: flex;
    flex-direction: column;
    gap: 6px;
    width: var(--pf-lane-w);
    padding: 10px;
    border-radius: 14px;
    background: var(--pf-lane-bg);
    border: 1px solid var(--pf-lane-border);
}
.new-lane input {
    width: 100%;
    height: 30px;
    font-weight: 650;
}
.hint {
    font-size: var(--pf-text-caption);
    color: var(--pf-text-tertiary);
}
.filter-note {
    margin: -8px 16px 10px;
    font-size: 0.7rem;
    color: var(--pf-text-tertiary);
}


.setup {
    max-width: 440px;
    margin: 48px auto;
    padding: 28px;
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 10px;
    text-align: center;
    color: var(--text-muted);
}
.setup h2 {
    margin: 4px 0 0;
    font-size: 1.15rem;
    color: var(--text-normal);
}
.setup p {
    margin: 0 0 6px;
    font-size: 0.84rem;
    line-height: 1.5;
}
.setup-actions {
    display: flex;
    gap: 8px;
    flex-wrap: wrap;
    justify-content: center;
}

:global(body.pf-dragging),
:global(body.pf-dragging *) {
    cursor: grabbing !important;
}

.dedicate-panel {
    display: flex;
    flex-direction: column;
    gap: 10px;
    margin: 0 16px 10px;
    padding: 12px 14px;
    border-radius: 12px;
    background: var(--pf-lane-bg);
    border: 1px solid color-mix(in srgb, var(--interactive-accent) 32%, var(--pf-lane-border));
    box-shadow: var(--pf-card-shadow);
}
.dedicate-head {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: 10px;
}
.dedicate-head strong {
    font-size: 0.84rem;
}
.dedicate-sub {
    margin: 2px 0 0;
    font-size: 0.72rem;
    color: var(--text-muted);
    line-height: 1.4;
}
.dedicate-grid {
    display: grid;
    grid-template-columns: minmax(180px, 260px) minmax(0, 1fr);
    gap: 10px 14px;
}
.dedicate-field {
    display: flex;
    flex-direction: column;
    gap: 4px;
    font-size: 0.72rem;
    font-weight: 600;
    color: var(--text-muted);
}
.dedicate-field small {
    font-weight: 400;
    color: var(--pf-text-tertiary);
}
.dedicate-field input {
    height: 30px;
    font-size: 0.8rem;
}
.dedicate-tags-box {
    position: relative;
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 5px;
    min-height: 32px;
    padding: 3px 6px;
    border-radius: 8px;
    background: var(--background-primary);
    border: 1px solid var(--background-modifier-border);
}
.d-tag {
    display: inline-flex;
    align-items: center;
    gap: 3px;
    height: 22px;
    padding: 0 5px 0 8px;
    border-radius: 99px;
    font-size: 0.72rem;
    font-weight: 600;
    color: var(--text-accent, var(--interactive-accent));
    background: color-mix(in srgb, var(--interactive-accent) 12%, transparent);
}
.d-tag button {
    display: inline-grid;
    place-items: center;
    width: 15px;
    height: 15px;
    padding: 0;
    border: none;
    border-radius: 50%;
    box-shadow: none;
    background: transparent;
    color: inherit;
    cursor: pointer;
}
.d-input-wrap {
    position: relative;
    flex: 1 1 130px;
    min-width: 110px;
}
.d-input-wrap input {
    width: 100%;
    height: 24px;
    padding: 0 4px;
    border: none;
    box-shadow: none;
    background: transparent;
    font-size: 0.78rem;
}
.d-input-wrap input:focus {
    box-shadow: none;
}
.d-add {
    height: 22px;
    padding: 0 8px;
    border-radius: 6px;
    font-size: 0.72rem;
    cursor: pointer;
}
.d-suggest {
    position: absolute;
    left: -6px;
    right: -6px;
    top: calc(100% + 6px);
    z-index: 30;
    display: flex;
    flex-direction: column;
    max-height: 185px;
    overflow-y: auto;
    padding: 4px;
    border-radius: 9px;
    background: var(--background-primary);
    border: 1px solid var(--background-modifier-border);
    box-shadow: 0 12px 28px -8px rgba(0, 0, 0, 0.28);
}
.d-suggest-item {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    width: 100%;
    height: auto;
    padding: 5px 8px;
    border: none;
    border-radius: 6px;
    box-shadow: none;
    background: transparent;
    text-align: left;
    font-size: 0.76rem;
    cursor: pointer;
}
.d-suggest-item.active,
.d-suggest-item:hover {
    background: color-mix(in srgb, var(--interactive-accent) 14%, transparent);
}
.d-suggest-tag {
    font-weight: 600;
    color: var(--text-accent, var(--interactive-accent));
}
.d-suggest-hint {
    font-size: var(--pf-text-caption);
    color: var(--pf-text-tertiary);
}
.dedicate-picks {
    display: flex;
    flex-wrap: wrap;
    gap: 5px;
}
.pick-chip {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    height: auto;
    padding: 3px 9px;
    border-radius: 99px;
    border: 1px solid var(--background-modifier-border);
    box-shadow: none;
    background: var(--pf-card-bg);
    color: var(--text-muted);
    font-size: 0.7rem;
    cursor: pointer;
}
.pick-chip:hover {
    border-color: var(--interactive-accent);
    color: var(--text-normal);
}
.pick-chip.on {
    background: var(--interactive-accent);
    border-color: var(--interactive-accent);
    color: var(--text-on-accent, #fff);
}
.pick-chip.accent {
    border-style: dashed;
    color: var(--text-accent, var(--interactive-accent));
}
.dedicate-actions {
    display: flex;
    align-items: center;
    gap: 8px;
}
.dedicate-actions .spacer {
    flex: 1;
}
.d-clear {
    border: none;
    box-shadow: none;
    background: transparent;
    color: var(--text-muted);
    font-size: 0.74rem;
    cursor: pointer;
}
.d-clear:hover {
    color: var(--pf-danger-text);
}

/* The tag filter and the lane tabs share a line when there is room for both */
.strips {
    flex: none;
    display: flex;
    flex-wrap: wrap;
    align-items: flex-start;
    justify-content: space-between;
    row-gap: var(--pf-space-1);
}
.narrow .strips {
    display: block;
}
.tag-strip {
    max-width: 100%;
    box-sizing: border-box;
    min-width: 0;
    display: flex;
    align-items: center;
    gap: 6px;
    padding: 0 16px 8px;
    overflow-x: auto;
    overscroll-behavior-x: contain;
    scrollbar-width: none;
    -webkit-overflow-scrolling: touch;
}
.tag-strip::-webkit-scrollbar {
    display: none;
}
.strip-pill {
    flex: none;
    display: inline-flex;
    align-items: center;
    gap: 4px;
    height: 24px;
    padding: 0 9px;
    border-radius: 99px;
    border: 1px solid var(--background-modifier-border);
    box-shadow: none;
    background: var(--pf-card-bg);
    color: var(--text-muted);
    font-size: 0.71rem;
    font-weight: 600;
    cursor: pointer;
    white-space: nowrap;
}
.strip-pill:hover {
    border-color: var(--interactive-accent);
    color: var(--text-normal);
}
.strip-pill.branch:not(.on) {
    border-color: color-mix(in srgb, var(--interactive-accent) 32%, var(--background-modifier-border));
}
.strip-pill.on {
    background: var(--interactive-accent);
    border-color: var(--interactive-accent);
    color: var(--text-on-accent, #fff);
}
.strip-n {
    font-size: var(--pf-text-caption);
    font-weight: 500;
    font-variant-numeric: tabular-nums;
}

/* ---- Narrow: one lane fills the view, tabs switch between them ---- */
.narrow .dedicate-grid {
    grid-template-columns: 1fr;
}
.narrow .dedicate-panel {
    margin: 0 12px 8px;
}
.narrow .tag-strip {
    padding: 0 12px 6px;
}
:global(body.is-mobile) .dedicate-field input,
:global(body.is-mobile) .d-input-wrap input,
:global(body.is-mobile) .search input {
    font-size: max(16px, 0.82rem);
}
:global(body.is-mobile) .d-suggest-item {
    min-height: 36px;
    font-size: 0.84rem;
}
/* Touch screens: every control gets a 44 pt target; pills keep their look inside a taller hit area */
:global(body.is-mobile) .strip-pill {
    position: relative;
    z-index: 0;
    height: 44px;
    font-size: 0.76rem;
    border-color: transparent;
    background: transparent;
}
:global(body.is-mobile) .strip-pill::before {
    content: '';
    position: absolute;
    inset: 8px 0;
    z-index: -1;
    border-radius: var(--pf-radius-pill);
    border: 1px solid var(--pf-hairline);
    background: var(--pf-card-bg);
}
:global(body.is-mobile) .strip-pill.on {
    background: transparent;
}
:global(body.is-mobile) .strip-pill.on::before {
    border-color: var(--interactive-accent);
    background: var(--interactive-accent);
}
:global(body.is-mobile) .tag-strip {
    padding-bottom: 0;
}
:global(body.is-mobile) .dedicate-chip {
    position: relative;
    min-height: 32px;
    font-size: 0.76rem;
}
:global(body.is-mobile) .dedicate-chip::after {
    content: '';
    position: absolute;
    inset: -6px -2px;
}
:global(body.is-mobile) .tool {
    width: 44px;
    height: 44px;
}
:global(body.is-mobile) .tools {
    gap: 0;
    margin-right: -8px;
}
.narrow .board-head {
    gap: var(--pf-space-1);
    padding: 10px 12px 8px;
}
.narrow h1 {
    font-size: 1.12rem;
}
/* On a narrow board the empty chip is just its tag icon, so the title keeps its line */
.narrow .dedicate-chip:not(.set) {
    padding: 0;
    width: 32px;
    justify-content: center;
}
.narrow .dedicate-label {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip: rect(0 0 0 0);
    white-space: nowrap;
}
.narrow .today,
.narrow .counts,
.narrow .milestone {
    display: none;
}
.narrow .status-row {
    column-gap: 10px;
    min-height: 0;
}
.narrow .player {
    display: contents;
}
.narrow .ledger {
    order: 1;
    gap: 10px;
    padding-left: 0;
    border-left: none;
}
.narrow .summary {
    order: 2;
    margin-left: auto;
    flex-wrap: nowrap;
}
.narrow .progress {
    width: 72px;
    margin-left: 0;
}
.narrow .focus-slot {
    order: 3;
    flex-basis: 100%;
    margin-top: 4px;
}
/* The filter is a button until it is tapped or has something in it */
:global(body.is-mobile) .narrow .search input {
    width: 44px;
    height: 44px;
}
.narrow .search input {
    width: 30px;
    padding: 0;
    opacity: 0;
    background: transparent;
    border-color: transparent;
}
.narrow .search:focus-within input,
.narrow .search.on input {
    width: 140px;
    padding: 0 24px 0 28px;
    opacity: 1;
    background: var(--background-modifier-form-field);
    border-color: var(--background-modifier-border);
}
.narrow .search > :global(.pf-icon) {
    color: var(--text-muted);
}
:global(body.is-mobile) .narrow .search:not(:focus-within):not(.on) > :global(.pf-icon) {
    left: 15px;
}
/* The tab pills stay 32 px to the eye; an invisible margin around them makes the 44 pt target */
:global(body.is-mobile) .lane-tabs {
    padding-top: 8px;
    padding-bottom: 8px;
}
:global(body.is-mobile) .tab {
    position: relative;
    font-size: 0.8rem;
}
:global(body.is-mobile) .tab::after {
    content: '';
    position: absolute;
    inset: -7px -3px;
}
:global(body.is-mobile) .tab.add::after {
    inset: -7px -9px -7px -3px;
}

.lane-nav {
    display: flex;
    align-items: center;
    max-width: 100%;
    /* Exactly as tall as the tag filter, so sharing its line moves nothing */
    margin-top: -6px;
    padding-bottom: 2px;
}
.narrow .lane-nav,
:global(body.is-mobile) .lane-nav {
    margin-top: -2px;
    padding-bottom: var(--pf-space-1);
}
.lane-steps {
    flex: none;
    display: flex;
    gap: var(--pf-space-1);
    padding-right: 16px;
}
.narrow .lane-steps {
    padding-right: 12px;
}
/* As with the board's own tools, the last icon lines up with the edge */
:global(body.is-mobile) .lane-steps {
    padding-right: 8px;
}
.lane-tabs {
    flex: 0 1 auto;
    width: 100%;
    box-sizing: border-box;
    min-width: 0;
    display: flex;
    gap: 6px;
    padding: 4px 16px;
    overflow-x: auto;
    overscroll-behavior-x: contain;
    scrollbar-width: none;
    -webkit-overflow-scrolling: touch;
}
.lane-tabs::-webkit-scrollbar {
    display: none;
}
.narrow .lane-tabs {
    padding: 4px 12px;
}
/* Tabs that do not fit fade out before the buttons */
.lane-tabs:not(:last-child) {
    --fade: linear-gradient(to right, #000 calc(100% - 12px), transparent);
    padding-right: 12px;
    -webkit-mask: var(--fade);
    mask: var(--fade);
}
.tab {
    flex: none;
    display: inline-flex;
    align-items: center;
    gap: 5px;
    height: 28px;
    padding: 0 11px;
    border: 1px solid transparent;
    border-radius: 99px;
    box-shadow: none;
    background: var(--background-modifier-hover);
    color: var(--text-muted);
    font-size: 0.76rem;
    font-weight: 600;
    white-space: nowrap;
    cursor: pointer;
    transition: background-color 0.15s, border-color 0.15s, color 0.15s;
}
.narrow .tab,
:global(body.is-mobile) .tab {
    height: 32px;
}
.tab :global(.pf-icon) {
    color: var(--pf-text-tertiary);
}
.tab.active :global(.pf-icon) {
    color: var(--interactive-accent);
}
.tab.done :global(.pf-icon) {
    color: var(--pf-growth-text);
}
.tab.on {
    color: var(--text-normal);
    background: var(--pf-card-bg);
    border-color: var(--pf-lane-border);
    box-shadow: var(--pf-card-shadow);
}
.tab-title {
    max-width: 140px;
    overflow: hidden;
    text-overflow: ellipsis;
}
.tab .n {
    font-weight: 700;
    font-variant-numeric: tabular-nums;
    color: var(--pf-text-tertiary);
}
.tab.over .n {
    color: var(--pf-warn-text);
}
.tab.add {
    width: 32px;
    padding: 0;
    justify-content: center;
}
/* While a card is being dragged, the tabs are places to drop it */
.lane-tabs.dragging .tab:not(.add) {
    border-style: dashed;
    border-color: color-mix(in srgb, var(--interactive-accent) 40%, transparent);
}
.lane-tabs.dragging .tab.add {
    visibility: hidden;
}
.tab.drop {
    color: var(--interactive-accent);
    border-style: solid;
    border-color: var(--interactive-accent);
    background: color-mix(in srgb, var(--interactive-accent) 14%, transparent);
}
.tab.drop :global(.pf-icon),
.tab.drop .n {
    color: inherit;
}

.narrow .pf-lanes {
    gap: 10px;
    padding: 2px 12px 12px;
    scroll-padding: 0 12px;
    scroll-snap-type: x mandatory;
}
.narrow .pf-lanes.hidden {
    display: none;
}
/* The lanes keep at least half of a low pane */
.stats-slot {
    flex: none;
    max-height: 50%;
    overflow-y: auto;
}
.narrow .stats-slot {
    flex: 1 1 auto;
    min-height: 0;
    max-height: none;
    padding-bottom: 12px;
}
:global(body.pf-dragging) .narrow .pf-lanes {
    scroll-snap-type: none;
}
.narrow .pf-lanes > :global(.pf-lane) {
    width: calc(100% - 22px);
    scroll-snap-align: start;
    /* A fast swipe skips no lane; the tabs go further at once */
    scroll-snap-stop: always;
}
.narrow .pf-lanes > :global(.pf-lane.collapsed) {
    width: 42px;
}
.narrow .new-lane {
    width: calc(100% - 22px);
    scroll-snap-align: start;
}
/* The tabs end in the same button, which does not need a page of its own after the last lane */
.narrow .add-lane {
    display: none;
}
.narrow .filter-note {
    margin: -6px 12px 8px;
}
</style>
