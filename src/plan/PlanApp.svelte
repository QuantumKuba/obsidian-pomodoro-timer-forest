<script lang="ts">
import { onDestroy, onMount, tick } from 'svelte'
import { slide } from 'svelte/transition'
import { Menu, Notice, Platform } from 'obsidian'
import type PomodoroTimerPlugin from '../main'
import { workHours, taskKey, type Candidate, type DayBlock } from './PlanService'
import { blockLabel, covered, formatLength, parseBlockLine } from './PlanModel'
import { PlanDragger, planDrag } from './drag'
import DayColumn from './DayColumn.svelte'
import Icon from '../tasks/Icon.svelte'
import { addDays, clock, daysFromToday, describeDue, shortDate, toISO } from '../tasks/dates'
import { parseDateKey } from '../services/Progression'
import { clockMinute, gamificationStore, settings } from '../stores'
import { appHasDailyNotesPluginLoaded } from '../utils'

export let plugin: PomodoroTimerPlugin

const plan = plugin.plan!
const timer = plugin.timer!
const tracker = plugin.tracker!
const { days } = plan

/** From this width the tasks sit beside the day; from the second one a week fits as well. */
const WIDE = 680
const WEEK = 940
/** Fingers need taller quarter hours. */
const HOUR = Platform.isMobile ? 72 : 56

let width = 0
let week = false
let query = ''
let trayOpen = false
let candidates: Candidate[] = []
let leftovers: DayBlock[] = []
let carrying = false
let fresh = ''
let announcement = ''
let scroller: HTMLDivElement
let dragged: Candidate | null = null

$: now = $clockMinute
$: day = toISO(now)
$: minute = now.getHours() * 60 + now.getMinutes()
let date = toISO(new Date())
let lastDay = date
// A plan left open overnight moves on with the day
$: if (day !== lastDay) {
    if (date === lastDay) date = day
    lastDay = day
    void findLeftovers()
}

$: enabled = $settings.timeBlocking
$: ready = enabled && !!now && appHasDailyNotesPluginLoaded()
$: wide = width >= WIDE
$: span = week && width >= WEEK ? 7 : 1
$: dates = Array.from({ length: span }, (_, i) => addDays(date, i))
/** Where things are planned from the list: today when it is on screen. */
$: target = dates.includes(day) ? day : date

const watches = new Map<string, () => void>()
function watchDays(list: string[]) {
    for (const [d, stop] of watches) {
        if (list.includes(d)) continue
        stop()
        watches.delete(d)
    }
    for (const d of list) if (!watches.has(d)) watches.set(d, plan.watch(d))
}
$: watchDays(ready ? dates : [])

$: work = workHours($settings)
$: shown = dates.flatMap((d) => $days[d] ?? [])
$: planned = dates.reduce((sum, d) => sum + covered($days[d] ?? []), 0)
$: from = target === day ? Math.max(work.from, minute) : work.from
$: free = Math.max(0, work.to - from) - covered($days[target] ?? [], from, work.to)
$: finished = shown.filter((b) => b.done).length
$: feeds = $gamificationStore ? plan.islandForecast(shown.filter((b) => b.date >= day)).slice(0, 2) : []

$: working = $timer.inSession && $timer.mode === 'WORK'
$: running = working ? (runningBlock($days[day] ?? [], minute, $tracker.task)?.key ?? '') : ''
function runningBlock(blocks: DayBlock[], at: number, task: typeof $tracker.task) {
    const own = blocks.filter((b) => plan.isFocused(b, task))
    return own.find((b) => b.start <= at && b.end > at) ?? own.find((b) => !b.done)
}

$: heading = headingOf(date, day)
function headingOf(d: string, _today: string) {
    const n = daysFromToday(d)
    if (n === 0) return 'Today'
    if (n === 1) return 'Tomorrow'
    if (n === -1) return 'Yesterday'
    return parseDateKey(d).toLocaleDateString(undefined, { weekday: 'long' })
}
const weekday = (d: string) => parseDateKey(d).toLocaleDateString(undefined, { weekday: 'short' })

// ---------------------------------------------------------------------------
// The list of tasks to plan
// ---------------------------------------------------------------------------

$: listShown = ready && (wide || trayOpen)
$: if (listShown) void loadCandidates()
async function loadCandidates() {
    candidates = await plan.candidates()
}
let timerId: number | null = null
function refresh() {
    if (timerId !== null) window.clearTimeout(timerId)
    timerId = window.setTimeout(() => {
        timerId = null
        if (listShown) void loadCandidates()
    }, 250)
}

$: plannedKeys = new Set(shown.filter((b) => b.task).map((b) => taskKey(b.task!)))
$: words = query.trim().toLowerCase()
$: open = candidates.filter((c) => !c.task.blockLink || !plannedKeys.has(taskKey(c.task)))
$: list = open.filter((c) => !words || `${c.task.description} ${c.group}`.toLowerCase().includes(words)).slice(0, 60)

/** What is typed, as a block: "12:30 - 13:15 Lunch", or just "Lunch" for the next free half hour. */
$: typed = readTyped(query, target, $days, minute)
function readTyped(text: string, on: string, _days: unknown, _minute: number) {
    if (!text.trim()) return null
    const timed = parseBlockLine(`- ${text.trim()}`)
    if (timed?.text) return { text: timed.text, start: timed.start, minutes: timed.end - timed.start }
    const start = plan.freeStart(on, 30, $days[on] ?? [])
    return start === null ? null : { text: text.trim(), start, minutes: 30 }
}

async function addTyped() {
    if (!typed) return
    const block = typed
    query = ''
    if (await plan.add({ date: target, ...block })) await reveal(target, block.start)
    else query = block.text
}

async function place(c: Candidate, on = target, start = plan.freeStart(on, c.minutes, $days[on] ?? [])) {
    if (start === null) {
        new Notice(`There is no free ${formatLength(c.minutes)} left on this day. Drag the task to where it should go.`)
        return
    }
    if (await plan.add({ date: on, start, minutes: c.minutes, task: c.task })) await reveal(on, start)
}

/** Scrolls to a block that was just planned and marks it for a moment. */
async function reveal(on: string, start: number) {
    const block = $days[on]?.filter((b) => b.start === start).pop()
    if (!block) return
    fresh = block.key
    announcement = `${block.label} planned at ${clock(start)}`
    await tick()
    scroller?.querySelector(`[data-block="${CSS.escape(block.key)}"]`)?.scrollIntoView({ block: 'nearest' })
    window.setTimeout(() => (fresh = ''), 1000)
}

// ---------------------------------------------------------------------------
// Blocks
// ---------------------------------------------------------------------------

const dragger = new PlanDragger((d) => {
    if (d.kind === 'create') plan.compose({ date: d.date, start: d.start, minutes: d.end - d.start })
    else if (d.kind === 'add') {
        if (dragged) void place(dragged, d.date, d.start)
    } else if (d.block) void shift(d.block, d.start, d.end, d.date)
})

async function shift(block: DayBlock, start: number, end: number, on = block.date) {
    announcement = `${block.label}, ${clock(start)} to ${clock(end)}`
    const focused = document.activeElement?.getAttribute('data-block') === block.key
    await plan.change(block, { start, end }, on)
    if (!focused) return
    // Its time is part of what identifies it, so the keyboard focus follows by hand
    await tick()
    const moved = $days[on]?.find((b) => b.start === start && b.text === block.text)
    if (moved) scroller?.querySelector<HTMLElement>(`[data-block="${CSS.escape(moved.key)}"]`)?.focus()
}

function toggle(block: DayBlock) {
    if (!block.task && block.checked === null) return
    announcement = `${block.done ? 'Opened again' : 'Finished'}: ${block.label}`
    void plan.setDone(block, !block.done)
}

function blockMenu(block: DayBlock, e: MouseEvent) {
    const menu = new Menu()
    if (!block.done) menu.addItem((i) => i.setTitle('Focus and start the timer').setIcon('play').setSection('focus').onClick(() => void plan.focus(block)))
    menu.addItem((i) => i.setTitle('Edit').setIcon('pencil').setSection('block').onClick(() => plan.edit(block)))
    if (block.task || block.checked !== null) {
        menu.addItem((i) => i.setTitle(block.done ? 'Open again' : 'Finish').setIcon(block.done ? 'rotate-ccw' : 'check-circle-2').setSection('block').onClick(() => toggle(block)))
    }
    const next = addDays(block.date < day ? day : block.date, block.date < day ? 0 : 1)
    menu.addItem((i) =>
        i.setTitle(next === day ? 'Move to today' : 'Move to the next day').setIcon('arrow-right').setSection('block').onClick(() => void plan.change(block, {}, next)),
    )
    menu.addItem((i) => i.setTitle('Open note').setIcon('file-text').setSection('note').onClick(() => void plan.openNote(block)))
    menu.addItem((i) => i.setTitle('Remove from the plan').setIcon('trash-2').setSection('danger').onClick(() => void plan.remove(block)))
    menu.showAtMouseEvent(e)
}

// ---------------------------------------------------------------------------
// Unfinished blocks
// ---------------------------------------------------------------------------

async function findLeftovers() {
    leftovers = plugin.getSettings().timeBlocking && appHasDailyNotesPluginLoaded() ? await plan.leftovers() : []
}
$: if (ready) void findLeftovers()

async function carryOver() {
    carrying = true
    const all = leftovers.length
    const moved = await plan.carryOver(leftovers)
    carrying = false
    leftovers = []
    announcement = `${moved} moved to today`
    if (moved < all) new Notice(`${all - moved} of ${all} blocks did not fit today and stay where they were.`)
}

// ---------------------------------------------------------------------------

function step(by: number) {
    date = addDays(date, by * span)
}

/** Opens the day at the current time, or at its first block. */
async function scrollToNow() {
    await tick()
    if (!scroller) return
    const first = Math.min(work.from, ...($days[date] ?? []).map((b) => b.start))
    scroller.scrollTop = ((dates.includes(day) ? minute : first) / 60 - 1.2) * HOUR
}
let scrolled = ''
$: if (scroller && $days[date] && scrolled !== date) {
    scrolled = date
    void scrollToNow()
}

onMount(() => {
    const changed = plugin.app.metadataCache.on('changed', (file) => {
        if (plugin.boardWatcher?.isBoard(file)) refresh()
    })
    const stop = plugin.tasks?.subscribe(refresh)
    return () => {
        plugin.app.metadataCache.offref(changed)
        stop?.()
    }
})
onDestroy(() => {
    dragger.destroy()
    watchDays([])
    if (timerId !== null) window.clearTimeout(timerId)
})
</script>

<div class="plan" class:wide class:is-week={span > 1} bind:clientWidth={width}>
    {#if !enabled}
        <div class="empty">
            <Icon name="clock" size={28} />
            <h2>Time blocking is off</h2>
            <p>Give your tasks and cards a time of day. Blocks are kept in your daily notes, and focusing on one when you planned to pays a little more.</p>
            <button class="mod-cta" on:click={() => plugin.storageManager.updateSettings((s) => ({ ...s, timeBlocking: true }))}>Turn on time blocking</button>
        </div>
    {:else if !ready}
        <div class="empty">
            <Icon name="calendar" size={28} />
            <h2>Daily notes are off</h2>
            <p>The day plan is kept in your daily notes. Turn on the Daily notes core plugin (or Periodic Notes) to use it.</p>
        </div>
    {:else}
        <header>
            <div class="nav">
                <button class="tool" aria-label={span > 1 ? 'Previous week' : 'Previous day'} on:click={() => step(-1)}><Icon name="chevron-left" size={18} /></button>
                <h2 aria-live="polite">
                    {#if span > 1}{shortDate(dates[0])} – {shortDate(dates[6])}{:else}{heading}<span class="date">{shortDate(date)}</span>{/if}
                </h2>
                <button class="tool" aria-label={span > 1 ? 'Next week' : 'Next day'} on:click={() => step(1)}><Icon name="chevron-right" size={18} /></button>
                {#if date !== day}<button class="today" on:click={() => (date = day)}>Today</button>{/if}
            </div>
            {#if width >= WEEK}
                <div class="seg" role="group" aria-label="Days shown">
                    <button class:active={!week} aria-pressed={!week} on:click={() => (week = false)}>Day</button>
                    <button class:active={week} aria-pressed={week} on:click={() => (week = true)}>Week</button>
                </div>
            {/if}
            <button class="new" aria-label="New block" on:click={() => plan.compose({ date: target })}><Icon name="plus" size={15} />{#if wide}<span>New block</span>{/if}</button>
        </header>

        <p class="summary">
            {#if planned}
                <span><b>{formatLength(planned)}</b> planned</span>
                {#if finished}<span>{finished} of {shown.length} done</span>{/if}
            {:else}
                <span>Nothing planned yet</span>
            {/if}
            {#if span === 1 && date >= day && free > 0}<span>{formatLength(free)} free until {clock(work.to)}</span>{/if}
            {#each feeds as f (f.name)}
                <span class="feed" title={f.bridge ? `Focus minutes this plan lays into the bridge to ${f.name}` : `Focus minutes this plan brings to ${f.name}`}>
                    <Icon name="map" size={11} />{f.minutes}m {f.bridge ? 'of bridge to' : 'for'} {f.name}
                </span>
            {/each}
        </p>

        {#if leftovers.length && dates.includes(day)}
            <div class="left" transition:slide={{ duration: 160 }}>
                <span>{leftovers.length} unfinished from {daysFromToday(leftovers[0].date) === -1 ? 'yesterday' : weekday(leftovers[0].date)}</span>
                <button disabled={carrying} on:click={carryOver}>Move to today</button>
                <button class="tool" aria-label="Dismiss" on:click={() => (leftovers = [])}><Icon name="x" size={14} /></button>
            </div>
        {/if}

        <div class="main">
            <div class="pf-plan-scroll" bind:this={scroller}>
                {#if span > 1}
                    <div class="heads" style="--days:{span}">
                        <span></span>
                        {#each dates as d (d)}
                            {@const total = covered($days[d] ?? [])}
                            <button class:is-today={d === day} aria-label="Show {shortDate(d)}" on:click={() => { date = d; week = false }}>
                                <b>{weekday(d)}</b> {parseDateKey(d).getDate()}<small>{total ? formatLength(total) : ''}</small>
                            </button>
                        {/each}
                    </div>
                {/if}
                <div class="grid" style="--days:{span};--hour:{HOUR}px;--gutter:{span > 1 ? 3 : 10}px">
                    <div class="hours" aria-hidden="true">
                        {#each Array(23) as _, i}<span style="top:{(i + 1) * HOUR}px">{clock((i + 1) * 60)}</span>{/each}
                    </div>
                    {#each dates as d (d)}
                        <DayColumn
                            date={d}
                            blocks={$days[d]}
                            trees={$gamificationStore.dailyLogs[d]?.trees}
                            hour={HOUR}
                            {work}
                            now={d === day ? minute : null}
                            {dragger}
                            {running}
                            {fresh}
                            onCreate={(on, start) => plan.compose({ date: on, start })}
                            onEdit={(b) => plan.edit(b)}
                            onToggle={toggle}
                            onFocus={(b) => void plan.focus(b)}
                            onRemove={(b) => void plan.remove(b)}
                            onMenu={blockMenu}
                            onShift={(b, start, end) => void shift(b, start, end)}
                        />
                    {/each}
                </div>
            </div>

            <aside class="tray" class:open={trayOpen} aria-label="Tasks to plan">
                {#if !wide}
                    <button class="tray-head" aria-expanded={trayOpen} on:click={() => (trayOpen = !trayOpen)}>
                        <Icon name="list-checks" size={15} /><span>Plan a task</span><Icon name={trayOpen ? 'chevron-down' : 'chevron-up'} size={15} />
                    </button>
                {/if}
                {#if wide || trayOpen}
                    <form class="find" on:submit|preventDefault={addTyped}>
                        <input type="text" bind:value={query} placeholder="Find a task or type a block" aria-label="Find a task, or type a new block" enterkeyhint="done" />
                        {#if typed}
                            <button type="submit" class="typed"><Icon name="plus" size={13} /><span>Add “{typed.text}” at {clock(typed.start)}</span></button>
                        {/if}
                    </form>
                    <ul>
                        {#each list as c (`${c.task.path}|${c.task.line}`)}
                            {@const due = c.task.due ? describeDue(c.task.due) : null}
                            {@const name = blockLabel(c.task.description)}
                            <li>
                                <!-- Dragging is a shortcut for the button -->
                                <!-- svelte-ignore a11y-no-static-element-interactions -->
                                <div
                                    class="row"
                                    class:source={$planDrag?.kind === 'add' && dragged === c}
                                    on:pointerdown={(e) => {
                                        if (e.target instanceof Element && e.target.closest('button')) return
                                        dragged = c
                                        dragger.down(e, { kind: 'add', label: name, minutes: c.minutes })
                                    }}
                                >
                                    <div class="what">
                                        <span class="name">{name}</span>
                                        <span class="meta">
                                            {#if due && (due.tone === 'overdue' || due.tone === 'today')}<span class="due {due.tone}">{due.text}</span>{/if}
                                            <span class="from">{c.group}</span>
                                            <span class="len">{formatLength(c.minutes)}</span>
                                        </span>
                                    </div>
                                    <button class="tool" aria-label="Plan {name} in the next free {formatLength(c.minutes)}" on:click={() => place(c)}><Icon name="plus" size={16} /></button>
                                </div>
                            </li>
                        {:else}
                            <li class="none">{words ? 'No task matches.' : 'Every open task on your boards and in the current note is planned.'}</li>
                        {/each}
                    </ul>
                {/if}
            </aside>
        </div>
    {/if}
    <div class="pf-sr-only" aria-live="polite">{announcement}</div>
</div>

<style>
.plan {
    height: 100%;
    display: flex;
    flex-direction: column;
    min-height: 0;
    background: var(--background-primary);
}
header {
    flex: none;
    display: flex;
    align-items: center;
    gap: var(--pf-space-2);
    padding: 10px 12px 2px;
}
.nav {
    flex: 1;
    min-width: 0;
    display: flex;
    align-items: center;
    gap: 2px;
    margin-left: -6px;
}
h2 {
    margin: 0;
    font-size: 1.05rem;
    font-weight: 650;
    line-height: 1.3;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
}
.date {
    margin-left: 6px;
    font-size: var(--pf-text-sub);
    font-weight: 400;
    color: var(--text-muted);
}
.tool {
    flex: none;
    display: inline-grid;
    place-items: center;
    width: 30px;
    height: 30px;
    padding: 0;
    border: none;
    border-radius: var(--pf-radius-s);
    box-shadow: none;
    background: transparent;
    color: var(--text-muted);
    cursor: pointer;
}
.tool:hover {
    background: var(--background-modifier-hover);
    color: var(--text-normal);
}
.today,
.new {
    flex: none;
    display: inline-flex;
    align-items: center;
    gap: 5px;
    height: 30px;
    padding: 0 10px;
    font-size: var(--pf-text-sub);
}
.seg {
    display: flex;
    gap: 2px;
    padding: 2px;
    border-radius: var(--pf-radius-m);
    background: var(--pf-surface-raised);
}
.seg button {
    height: 26px;
    padding: 0 12px;
    font-size: var(--pf-text-footnote);
    color: var(--text-muted);
    background: transparent;
    box-shadow: none;
    border: none;
    border-radius: calc(var(--pf-radius-m) - 2px);
}
.seg button.active {
    color: var(--text-normal);
    background: var(--background-primary);
    box-shadow: 0 1px 2px rgba(0, 0, 0, 0.12), 0 0 0 0.5px var(--pf-hairline);
    font-weight: 600;
}
.summary {
    flex: none;
    display: flex;
    flex-wrap: wrap;
    gap: 2px 14px;
    margin: 0;
    padding: 0 12px 10px;
    font-size: var(--pf-text-sub);
    color: var(--text-muted);
    font-variant-numeric: tabular-nums;
}
.summary b {
    font-weight: 600;
    color: var(--text-normal);
}
.feed {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    color: var(--pf-growth-text);
}
.left {
    flex: none;
    display: flex;
    align-items: center;
    gap: var(--pf-space-2);
    margin: 0 12px 10px;
    padding: 4px 4px 4px 12px;
    border-radius: var(--pf-radius-m);
    background: color-mix(in srgb, var(--color-orange) 12%, var(--background-primary));
    font-size: var(--pf-text-sub);
}
.left span {
    flex: 1;
    min-width: 0;
}
.left button:not(.tool) {
    height: 28px;
    font-size: var(--pf-text-footnote);
}
.main {
    flex: 1;
    min-height: 0;
    display: flex;
    flex-direction: column;
    border-top: 1px solid var(--pf-hairline);
}
.wide .main {
    flex-direction: row-reverse;
}
.pf-plan-scroll {
    flex: 1;
    min-width: 0;
    min-height: 0;
    overflow-y: auto;
    overscroll-behavior: contain;
}
.heads,
.grid {
    display: grid;
    grid-template-columns: 58px repeat(var(--days), minmax(0, 1fr));
}
.heads {
    position: sticky;
    top: 0;
    z-index: 5;
    background: var(--background-primary);
    border-bottom: 1px solid var(--pf-hairline);
}
.heads button {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    justify-content: center;
    gap: 0 5px;
    height: auto;
    min-height: 40px;
    padding: 4px;
    border: none;
    border-radius: 0;
    box-shadow: none;
    background: transparent;
    font-size: var(--pf-text-sub);
    color: var(--text-muted);
}
.heads b {
    font-weight: 600;
    color: var(--text-normal);
}
.heads small {
    width: 100%;
    min-height: 1.3em;
    font-size: var(--pf-text-caption);
    font-variant-numeric: tabular-nums;
}
.heads .is-today,
.heads .is-today b {
    color: var(--text-accent);
}
.grid {
    /* A line on every hour */
    background-image: linear-gradient(var(--pf-hairline), var(--pf-hairline)), repeating-linear-gradient(to bottom, var(--pf-hairline) 0 1px, transparent 1px var(--hour));
    background-size: 0 0, calc(100% - 50px) 100%;
    background-position: 0 0, 50px 0;
    background-repeat: no-repeat;
}
.hours {
    position: relative;
}
.hours span {
    position: absolute;
    right: 12px;
    transform: translateY(-50%);
    font-size: var(--pf-text-caption);
    color: var(--pf-text-tertiary);
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
}
.tray {
    flex: none;
    display: flex;
    flex-direction: column;
    min-height: 0;
    border-top: 1px solid var(--pf-hairline);
    background: var(--background-primary);
}
.tray.open {
    height: 46%;
}
.wide .tray {
    width: 270px;
    height: auto;
    border-top: none;
    border-right: 1px solid var(--pf-hairline);
}
.tray-head {
    flex: none;
    display: flex;
    align-items: center;
    gap: var(--pf-space-2);
    width: 100%;
    height: 40px;
    padding: 0 14px;
    border: none;
    border-radius: 0;
    box-shadow: none;
    background: transparent;
    font-size: var(--pf-text-sub);
    font-weight: 600;
    color: var(--text-normal);
}
.tray-head span {
    flex: 1;
    text-align: left;
}
.find {
    flex: none;
    display: flex;
    flex-direction: column;
    gap: 6px;
    padding: 10px 12px 6px;
}
.tray.open .find {
    padding-top: 2px;
}
.find input {
    width: 100%;
}
.typed {
    display: flex;
    align-items: center;
    justify-content: flex-start;
    gap: 6px;
    min-height: 30px;
    height: auto;
    padding: 4px 10px;
    font-size: var(--pf-text-sub);
    text-align: left;
    white-space: normal;
}
.typed span {
    min-width: 0;
    overflow-wrap: anywhere;
}
ul {
    flex: 1;
    min-height: 0;
    margin: 0;
    padding: 0 6px 12px;
    overflow-y: auto;
    list-style: none;
}
li {
    margin: 0;
    padding: 0;
}
.row {
    display: flex;
    align-items: center;
    gap: 4px;
    padding: 6px 2px 6px 8px;
    border-radius: var(--pf-radius-s);
    cursor: grab;
    user-select: none;
    -webkit-user-select: none;
    touch-action: pan-y;
}
.row:hover {
    background: var(--background-modifier-hover);
}
.row.source {
    opacity: 0.4;
}
.what {
    flex: 1;
    min-width: 0;
}
.name {
    display: -webkit-box;
    -webkit-line-clamp: 2;
    -webkit-box-orient: vertical;
    overflow: hidden;
    font-size: var(--pf-text-sub);
    line-height: 1.35;
    overflow-wrap: anywhere;
}
.meta {
    display: flex;
    gap: 8px;
    font-size: var(--pf-text-caption);
    line-height: 1.5;
    color: var(--text-muted);
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
}
.from {
    overflow: hidden;
    text-overflow: ellipsis;
}
.due {
    font-weight: 600;
}
.due.today {
    color: var(--pf-warn-text);
}
.due.overdue {
    color: var(--pf-danger-text);
}
.none {
    padding: 12px 8px;
    font-size: var(--pf-text-sub);
    color: var(--text-muted);
}
.empty {
    margin: auto;
    max-width: 340px;
    padding: 24px;
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 8px;
    text-align: center;
    color: var(--text-muted);
}
.empty h2 {
    color: var(--text-normal);
}
.empty p {
    margin: 0 0 8px;
    font-size: var(--pf-text-sub);
    line-height: 1.5;
}
:global(body.pf-dragging),
:global(body.pf-dragging *) {
    cursor: grabbing !important;
}
:global(body.is-mobile) .tool,
:global(body.is-mobile) .new {
    min-width: 44px;
    height: 44px;
}
:global(body.is-mobile) .new {
    justify-content: center;
}
:global(body.is-mobile) :is(.today, .tray-head, .typed, .find input, .seg button, .left button:not(.tool)) {
    min-height: 44px;
}
</style>
