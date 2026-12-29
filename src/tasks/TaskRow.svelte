<script lang="ts">
import type { TaskItem } from 'Tasks'
import TaskItemComponent from 'TaskItemComponent.svelte'
import Icon from './Icon.svelte'
import Pomodoros from './Pomodoros.svelte'
import { clock, describeDue, describeStart, longDate } from './dates'
import { plannedToday } from '../stores'

export let item: TaskItem
/** The task the timer is focused on. */
export let active = false
/** The editor is open under this row. */
export let editing = false
/** Fill the row in as pomodoros are finished. */
export let showProgress = true
export let render: (content: string, el: HTMLElement) => void
export let onSelect: () => void
export let onEdit: () => void
export let onMenu: (e: MouseEvent) => void
/** Shown only because a subtask under it matches the search. */
export let context = false
/** Its subtasks are folded away. */
export let collapsed = false
export let onToggle: () => void = () => {}

$: depth = item.depth ?? 0
$: sub = item.subtasks ?? { done: 0, total: 0 }
$: rollup = item.rollup ?? { actual: item.actual, expected: item.expected }
// Pomodoros spent on the steps, when there are more than on the task's own line
$: rolledUp = sub.total > 0 && (rollup.actual > item.actual || rollup.expected > item.expected)

$: ratio = item.expected > 0 ? Math.min(100, (item.actual / item.expected) * 100) : 0
$: due = item.due ? describeDue(item.due, item.checked) : null
$: start = item.start ? describeStart(item.start) : null
/** The task's next time block today, when time blocking is on. */
$: planned = item.blockLink ? $plannedToday.get(`${item.path}#${item.blockLink.trim().slice(1)}`) : undefined
$: hasMeta = !!planned || item.actual > 0 || item.expected > 0 || !!due || !!start || !!item.lane || sub.total > 0
</script>

<!-- The whole row is a pointer shortcut; keyboard and screen readers use the status button -->
<!-- svelte-ignore a11y-click-events-have-key-events a11y-no-static-element-interactions -->
<div
    class="row"
    class:active
    class:checked={item.checked}
    class:editing
    class:waiting={!!start && start.tone === 'future' && !item.checked}
    class:has-progress={showProgress && ratio > 0}
    class:context
    class:subtask={depth > 0}
    style="--pct:{ratio}%; --depth:{depth}"
    on:click={onSelect}
    on:contextmenu|preventDefault={onMenu}
>
    <button class="status" aria-pressed={active} aria-label="Focus on {item.description}{item.checked ? ', done' : ''}" on:click|stopPropagation={onSelect}>
        <Icon name={item.checked ? 'check-circle' : 'circle'} size={14} />
    </button>

    <div class="body">
        <TaskItemComponent {render} content={item.description} />

        {#if hasMeta}
            <div class="meta">
                {#if sub.total > 0}
                    <button
                        class="chip steps"
                        class:all={sub.done === sub.total}
                        aria-expanded={!collapsed}
                        title="{sub.done} of {sub.total} subtasks done · {collapsed ? 'show' : 'hide'} them"
                        on:click|stopPropagation={onToggle}
                    >
                        <Icon name={collapsed ? 'chevron-right' : 'chevron-down'} size={10} />
                        <Icon name="list-checks" size={10} />{sub.done}/{sub.total}
                    </button>
                {/if}
                {#if item.lane}
                    <span class="chip lane" title="Lane on the board">{item.lane}</span>
                {/if}
                <Pomodoros actual={item.actual} expected={item.expected} />
                {#if rolledUp}
                    <span class="chip rollup" title="Pomodoros on this task and its subtasks: {rollup.actual} done{rollup.expected > 0 ? ` of ${rollup.expected} planned` : ''}">
                        <span class="roll-dot" aria-hidden="true"></span>{rollup.actual}{rollup.expected > 0 ? `/${rollup.expected}` : ''} in all
                    </span>
                {/if}
                {#if planned}
                    <span class="chip plan" title="Planned today, {clock(planned.start)} to {clock(planned.end)}"><Icon name="clock" size={10} />{clock(planned.start)}</span>
                {/if}
                {#if start}
                    <span class="chip start {start.tone}" title="Start date: {longDate(item.start)}">
                        <Icon name="play" size={10} filled />{start.text}
                    </span>
                {/if}
                {#if due}
                    <span class="chip due {due.tone}" title="Due: {longDate(item.due)}">
                        <Icon name="calendar" size={10} />{due.text}
                    </span>
                {/if}
            </div>
        {/if}
    </div>

    <button
        class="edit"
        class:on={editing}
        aria-label="Edit pomodoros and dates of {item.description}"
        aria-expanded={editing}
        on:click|stopPropagation={onEdit}
    >
        <Icon name="sliders" size={14} />
    </button>
</div>

<style>
.row {
    position: relative;
    display: flex;
    align-items: flex-start;
    gap: 8px;
    padding: 8px 8px 8px calc(12px + var(--depth, 0) * 18px);
    cursor: pointer;
    outline: none;
    background-color: transparent;
    transition: background-color 0.12s;
}
/* Pomodoro progress: a hairline along the bottom edge, like the board's lane bars; quiet enough not to read as a divider */
.row.has-progress {
    background-image: linear-gradient(color-mix(in srgb, var(--pf-growth) 55%, transparent), color-mix(in srgb, var(--pf-growth) 55%, transparent));
    /* Inset to the content column and lifted off the edge, so it reads as progress, not as a divider */
    background-origin: content-box;
    background-size: var(--pct) 2px;
    background-position: left calc(100% + 4px);
    background-repeat: no-repeat;
}
.row:hover {
    background-color: var(--background-modifier-hover);
}
.row:has(.status:focus-visible) {
    box-shadow: inset 0 0 0 2px var(--interactive-accent);
}
.row.active {
    background-color: color-mix(in srgb, var(--interactive-accent) 11%, transparent);
    box-shadow: inset 3px 0 0 var(--interactive-accent);
}
.row.active:has(.status:focus-visible) {
    box-shadow: inset 3px 0 0 var(--interactive-accent), inset 0 0 0 2px var(--interactive-accent);
}
/* A thread back up to the parent task */
.row.subtask::before {
    content: '';
    position: absolute;
    top: 0;
    bottom: 0;
    left: calc(18px + (var(--depth) - 1) * 18px);
    width: 1px;
    background: var(--background-modifier-border);
}
.row.subtask {
    padding-top: 6px;
    padding-bottom: 6px;
}
.row.context .body {
    opacity: 0.6;
}
.status {
    flex: none;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    /* A 28px target around the 14px glyph; the negative margins keep the glyph where it sat */
    width: 28px;
    height: 28px;
    margin: -5px -7px -7px;
    padding: 0;
    border: none;
    border-radius: var(--pf-radius-s);
    box-shadow: none;
    background: transparent;
    color: var(--text-muted);
    cursor: pointer;
}
/* The row draws the focus ring */
.row .status:focus-visible {
    outline: none;
}
:global(body.is-mobile) .status {
    width: 44px;
    height: 44px;
    margin: -13px -15px -15px;
}
.row.checked .status {
    color: var(--pf-growth-text);
}
.row.active .status {
    color: var(--interactive-accent);
}
.body {
    flex: 1;
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: 4px;
}
.row.checked .body :global(.pomodoro-tasks-item-desc) {
    text-decoration: line-through;
    color: var(--text-muted);
}
.row.waiting .body :global(.pomodoro-tasks-item-desc) {
    opacity: 0.7;
}

.meta {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 4px 8px;
    min-height: 16px;
}
.chip {
    display: inline-flex;
    align-items: center;
    gap: 3px;
    padding: 0 6px;
    height: 16px;
    border-radius: var(--pf-radius-pill);
    font-size: var(--pf-text-caption);
    font-weight: 600;
    white-space: nowrap;
    color: var(--text-muted);
    background: var(--background-modifier-hover);
}
.chip.steps {
    position: relative;
    height: 16px;
    padding: 0 6px 0 3px;
    border: none;
    box-shadow: none;
    cursor: pointer;
    font-variant-numeric: tabular-nums;
}
/* A taller invisible hit area, so the 16px chip is easy to tap without making the row taller */
.chip.steps::after {
    content: '';
    position: absolute;
    inset: -12px 0;
}
.chip.steps:hover {
    color: var(--text-normal);
    background: var(--background-modifier-active-hover, var(--background-modifier-hover));
}
.chip.steps.all {
    color: var(--pf-growth-text);
    background: color-mix(in srgb, var(--color-green) 14%, transparent);
}
.chip.rollup {
    gap: 4px;
    font-weight: 500;
    color: var(--pf-text-tertiary);
    background: transparent;
    padding: 0;
    font-variant-numeric: tabular-nums;
}
.roll-dot {
    width: 6px;
    height: 6px;
    border-radius: 50%;
    background: var(--pf-growth);
}
.chip.lane {
    max-width: 110px;
    overflow: hidden;
    text-overflow: ellipsis;
    border-radius: 5px;
    color: var(--text-muted);
    background: transparent;
    box-shadow: inset 0 0 0 1px var(--background-modifier-border);
}
.chip.past {
    color: var(--pf-text-tertiary);
    font-weight: 500;
}
.chip.later {
    color: var(--text-muted);
}
.chip.plan {
    color: var(--text-accent);
}
.chip.soon {
    color: var(--pf-warn-text);
    background: color-mix(in srgb, var(--color-orange, #e0a030) 14%, transparent);
}
.chip.today {
    color: var(--pf-warn-text);
    background: color-mix(in srgb, var(--color-orange, #e0a030) 22%, transparent);
}
.chip.overdue {
    color: var(--pf-danger-text);
    background: color-mix(in srgb, var(--color-red) 16%, transparent);
}
.chip.future {
    color: color-mix(in srgb, var(--color-blue, var(--interactive-accent)) 60%, var(--text-normal));
    background: color-mix(in srgb, var(--color-blue, var(--interactive-accent)) 14%, transparent);
}

.edit {
    flex: none;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 26px;
    height: 26px;
    margin: -2px 0;
    padding: 0;
    border: none;
    border-radius: var(--pf-radius-s);
    box-shadow: none;
    background: transparent;
    color: var(--pf-text-tertiary);
    cursor: pointer;
    transition: opacity var(--pf-dur-fast), background-color var(--pf-dur-fast), color var(--pf-dur-fast);
}
/* With a pointer the edit button waits for the row's hover or focus, so the list isn't a column of
   repeated icons; touch screens have no hover, so there it always shows */
@media (hover: hover) and (pointer: fine) {
    .row:not(:hover):not(:focus-within) .edit:not(.on) {
        opacity: 0;
    }
}
:global(body.is-mobile) .edit {
    width: 44px;
    height: 44px;
    margin: -11px -8px -11px 0;
    opacity: 1;
}
.edit:hover {
    background: var(--background-modifier-hover);
    color: var(--text-normal);
}
.edit.on {
    color: var(--interactive-accent);
    background: color-mix(in srgb, var(--interactive-accent) 14%, transparent);
}
</style>
