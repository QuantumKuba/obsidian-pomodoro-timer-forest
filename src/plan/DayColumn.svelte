<script lang="ts">
import type { PlantedTree } from '../types/forest'
import type { DayBlock } from './PlanService'
import { treesIn } from './PlanService'
import { DAY, formatLength, layout, SNAP } from './PlanModel'
import { minuteAt, planDrag, type PlanDragger } from './drag'
import { getSpecies } from '../assets/floraCatalog'
import { clock, longDate } from '../tasks/dates'
import Icon from '../tasks/Icon.svelte'

export let date: string
export let blocks: DayBlock[] = []
export let trees: PlantedTree[] = []
/** Pixels an hour takes. */
export let hour: number
export let work: { from: number; to: number }
/** Minutes since midnight on today's column; null on other days. */
export let now: number | null = null
export let dragger: PlanDragger
/** The block the running session is on. */
export let running = ''
/** A block that was just planned. */
export let fresh = ''
export let onCreate: (date: string, start: number) => void
export let onEdit: (block: DayBlock) => void
export let onToggle: (block: DayBlock) => void
export let onFocus: (block: DayBlock) => void
export let onRemove: (block: DayBlock) => void
export let onMenu: (block: DayBlock, e: MouseEvent) => void
export let onShift: (block: DayBlock, start: number, end: number) => void

/** Red and green are left out: they say overdue and done. */
const TONES = ['blue', 'purple', 'orange', 'cyan', 'pink']

/** Work of the same project always has the same colour. */
function toneOf(group: string): string {
    if (!group) return 'var(--text-faint)'
    let hash = 0
    for (const c of group) hash = (hash * 31 + c.charCodeAt(0)) >>> 0
    return `var(--color-${TONES[hash % TONES.length]})`
}

let width = 0

$: px = (minutes: number) => (minutes / 60) * hour
$: placed = layout(blocks).map((p) => {
    const end = Math.min(DAY, p.block.end)
    const height = Math.max(18, px(end - p.block.start) - 2)
    // As many lines of the title as leave room for its time
    const lines = Math.max(1, Math.floor((height - 23) / 16.25))
    return { ...p, end, height, lines, narrow: width / p.columns < 150, grown: treesIn(p.block, trees) }
})
$: drag = $planDrag?.date === date ? $planDrag : null

function onEmptyClick(e: MouseEvent) {
    if (dragger.justDragged || e.target !== e.currentTarget) return
    onCreate(date, Math.floor(minuteAt(e.currentTarget as HTMLElement, e.clientY) / (2 * SNAP)) * 2 * SNAP)
}

function onKey(e: KeyboardEvent, block: DayBlock) {
    if (e.target !== e.currentTarget || e.metaKey || e.ctrlKey || e.altKey) return
    const step = e.key === 'ArrowUp' ? -SNAP : e.key === 'ArrowDown' ? SNAP : 0
    if (step && e.shiftKey) {
        if (block.end + step - block.start >= SNAP && block.end + step <= DAY) onShift(block, block.start, block.end + step)
    } else if (step) {
        if (block.start + step >= 0 && block.end + step <= DAY) onShift(block, block.start + step, block.end + step)
    } else if (e.key === 'Enter') {
        onEdit(block)
    } else if (e.key === ' ') {
        onToggle(block)
    } else if (e.key === 'Delete' || e.key === 'Backspace') {
        onRemove(block)
    } else {
        return
    }
    e.preventDefault()
}
</script>

<!-- A click or drag on free time is a shortcut; the New block button does the same from the keyboard -->
<!-- svelte-ignore a11y-click-events-have-key-events a11y-no-noninteractive-element-interactions -->
<div
    class="day"
    role="group"
    aria-label={longDate(date)}
    data-plan-day={date}
    bind:clientWidth={width}
    style="height:{hour * 24}px"
    on:pointerdown={(e) => e.target === e.currentTarget && dragger.down(e, { kind: 'create', label: 'New block', minutes: 2 * SNAP })}
    on:click={onEmptyClick}
>
    <div class="off" style="top:0;height:{px(work.from)}px"></div>
    <div class="off" style="top:{px(work.to)}px;height:{px(DAY - work.to)}px"></div>
    {#if now !== null}<div class="now" style="top:{px(now)}px" aria-hidden="true"></div>{/if}

    {#each placed as { block, end, column, columns, height, lines, narrow, grown } (block.key)}
        <!-- svelte-ignore a11y-no-noninteractive-tabindex -->
        <div
            class="block"
            class:done={block.done}
            class:past={now !== null && end <= now && !block.done}
            class:current={now !== null && block.start <= now && end > now && !block.done}
            class:running={running === block.key}
            class:fresh={fresh === block.key}
            class:line={height < 38}
            class:narrow
            class:roomy={height >= 62}
            class:source={$planDrag?.block?.key === block.key}
            style="top:{px(block.start)}px;height:{height}px;--at:{column / columns};--share:{1 / columns};--lines:{lines};--gone:{now === null ? 0 : ((now - block.start) / (end - block.start)) * 100}%;--tone:{toneOf(block.group)}"
            data-block={block.key}
            role="group"
            aria-roledescription="time block"
            aria-label="{clock(block.start)} to {clock(block.end)}, {block.label}{block.group ? `, ${block.group}` : ''}{block.done ? ', done' : ''}{grown.length ? `, ${grown.length} grown` : ''}"
            aria-keyshortcuts="ArrowUp ArrowDown Shift+ArrowUp Shift+ArrowDown Enter Space Delete"
            tabindex="0"
            on:pointerdown|stopPropagation={(e) => {
                if (!(e.target instanceof Element && e.target.closest('button'))) dragger.down(e, { kind: 'move', label: block.label, minutes: block.end - block.start, block })
            }}
            on:click|stopPropagation={() => !dragger.justDragged && onEdit(block)}
            on:keydown={(e) => onKey(e, block)}
            on:contextmenu|preventDefault={(e) => !dragger.busy && onMenu(block, e)}
        >
            {#if block.task || block.checked !== null}
                <button class="check" class:on={block.done} aria-label="{block.done ? 'Open again' : 'Finish'}: {block.label}" on:click|stopPropagation={() => onToggle(block)}>
                    <Icon name={block.done ? 'check-circle' : 'circle'} size={14} />
                </button>
            {/if}
            <div class="text">
                <span class="label">{block.label}</span>
                <span class="when">{clock(block.start)}<span class="long">{' – '}{clock(block.end)}</span></span>
                {#if block.group}<span class="group">{block.group}</span>{/if}
            </div>
            {#if grown.length}
                <span class="grown" title="{grown.length} grown as planned">
                    {#each grown.slice(0, 5) as t (t.id)}<span class="tree">{@html getSpecies(t.speciesId)?.iconSvg ?? ''}</span>{/each}
                </span>
            {/if}
            {#if !block.done && now !== null && running !== block.key}
                <button class="play" aria-label="Focus on {block.label}" on:click|stopPropagation={() => onFocus(block)}><Icon name="play" size={11} filled /></button>
            {/if}
            <!-- The keyboard resizes with Shift and the arrows -->
            <div class="grip" aria-hidden="true" on:pointerdown|stopPropagation={(e) => dragger.down(e, { kind: 'resize', label: block.label, minutes: block.end - block.start, block })}></div>
        </div>
    {/each}

    {#if drag}
        <div class="ghost" class:short={px(drag.end - drag.start) < 40} style="top:{px(drag.start)}px;height:{Math.max(18, px(drag.end - drag.start) - 2)}px" aria-hidden="true">
            <span class="label">{drag.label}</span>
            <span class="when">{clock(drag.start)} – {clock(drag.end)} · {formatLength(drag.end - drag.start)}</span>
        </div>
    {/if}
</div>

<style>
.day {
    position: relative;
    min-width: 0;
    border-left: 1px solid var(--pf-hairline);
    cursor: copy;
    touch-action: pan-y;
    user-select: none;
    -webkit-user-select: none;
}
.off {
    position: absolute;
    inset-inline: 0;
    background: color-mix(in srgb, var(--background-secondary) 55%, transparent);
    pointer-events: none;
}
.now {
    position: absolute;
    inset-inline: -8px 0;
    height: 0;
    border-top: 2px solid var(--color-red);
    pointer-events: none;
}
.now::before {
    content: '';
    position: absolute;
    left: 0;
    top: -5px;
    width: 8px;
    height: 8px;
    border-radius: 50%;
    background: var(--color-red);
}
.block {
    position: absolute;
    left: calc((100% - var(--gutter)) * var(--at));
    width: calc((100% - var(--gutter)) * var(--share));
    display: flex;
    align-items: flex-start;
    gap: 2px;
    padding: 3px 6px 2px 4px;
    margin: 1px 0;
    overflow: hidden;
    /* The gap between neighbours is part of the block's own box, so percentages stay exact */
    border: 1px solid color-mix(in srgb, var(--tone) 38%, var(--background-primary));
    border-radius: var(--pf-radius-s);
    background: color-mix(in srgb, var(--tone) 15%, var(--background-primary));
    outline: 1px solid var(--background-primary);
    color: var(--text-normal);
    cursor: grab;
    transition: border-color var(--pf-dur-fast), opacity var(--pf-dur-fast);
}
.block:hover {
    border-color: color-mix(in srgb, var(--tone) 65%, var(--background-primary));
}
.block:focus-visible {
    outline: 2px solid var(--interactive-accent);
    outline-offset: 1px;
    z-index: 2;
}
/* The line for now runs behind the blocks, so it never strikes out a title: the part that has passed is tinted instead */
.block.current {
    border-color: var(--tone);
    background: linear-gradient(
        color-mix(in srgb, var(--tone) 30%, var(--background-primary)) var(--gone),
        color-mix(in srgb, var(--tone) 13%, var(--background-primary)) var(--gone)
    );
}
.block.running {
    border-color: var(--interactive-accent);
    box-shadow: inset 0 0 0 1px var(--interactive-accent);
}
.block.past {
    background: color-mix(in srgb, var(--tone) 7%, var(--background-primary));
}
.block.done {
    background: color-mix(in srgb, var(--pf-growth) 9%, var(--background-primary));
    border-color: color-mix(in srgb, var(--pf-growth) 26%, var(--background-primary));
}
.block.source {
    opacity: 0.4;
}
.block.line {
    align-items: center;
    padding-block: 0;
}
.text {
    flex: 1;
    align-self: stretch;
    min-width: 0;
    display: flex;
    /* A line that does not fit wraps out of sight as a whole instead of being cut in half */
    flex-flow: column wrap;
    gap: 1px;
    margin-left: 2px;
    overflow: hidden;
}
.text > span {
    width: 100%;
}
.line .text {
    flex-flow: row nowrap;
    align-items: center;
    gap: 6px;
}
.line .text > span {
    width: auto;
}
.line .when {
    flex: none;
}
.narrow {
    padding-inline: 4px;
}
.label {
    font-size: var(--pf-text-sub);
    font-weight: 600;
    line-height: 1.25;
    overflow: hidden;
    overflow-wrap: anywhere;
    display: -webkit-box;
    -webkit-line-clamp: var(--lines, 1);
    -webkit-box-orient: vertical;
}
.done .label {
    font-weight: 500;
    color: var(--text-muted);
}
.when,
.group {
    font-size: var(--pf-text-caption);
    line-height: 1.3;
    color: var(--text-muted);
    font-variant-numeric: tabular-nums;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
}
.line .long,
.narrow .long,
.line.narrow .when,
.narrow .play,
.narrow .check:not(.on),
.line .grown {
    display: none;
}
/* What grew here stands in the corner of the block */
.grown {
    position: absolute;
    right: 30px;
    bottom: 3px;
    display: flex;
    pointer-events: none;
}
.roomy .grown {
    right: 6px;
}
.tree,
.tree :global(svg) {
    display: block;
    width: 20px;
    height: 20px;
}
.check,
.play {
    flex: none;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 24px;
    height: 24px;
    margin: -2px 0;
    padding: 0;
    border: none;
    border-radius: var(--pf-radius-s);
    box-shadow: none;
    background: transparent;
    color: var(--text-muted);
    cursor: pointer;
}
.line :is(.check, .play) {
    height: 100%;
    max-height: 24px;
    margin: 0;
}
.check.on {
    color: var(--pf-growth-text);
}
.check:hover,
.play:hover {
    background: var(--background-modifier-hover);
    color: var(--text-normal);
}
@media (hover: hover) {
    .play {
        opacity: 0;
    }
    .block:is(:hover, :focus-within, .current) .play {
        opacity: 1;
    }
}
:global(body.is-mobile) .block:not(.line) :is(.check, .play) {
    width: 36px;
    height: 36px;
    margin: -8px -4px;
}
.grip {
    position: absolute;
    inset: auto 0 0;
    height: 7px;
    cursor: ns-resize;
    touch-action: none;
}
/* A finger needs more room, but not so much that a short block can no longer be moved */
:global(body.is-mobile) .grip {
    height: 14px;
}
:global(body.is-mobile) .line .grip {
    display: none;
}
:global(body.is-mobile) .grip::after,
.block:hover .grip::after {
    content: '';
    position: absolute;
    left: 50%;
    bottom: 2px;
    width: 20px;
    height: 3px;
    border-radius: 2px;
    transform: translateX(-50%);
    background: color-mix(in srgb, var(--tone) 55%, transparent);
}
.block.line:hover .grip::after {
    display: none;
}
.ghost {
    position: absolute;
    inset-inline: 0 var(--gutter);
    z-index: 4;
    display: flex;
    flex-direction: column;
    padding: 3px 8px;
    overflow: hidden;
    border: 1px solid var(--interactive-accent);
    border-radius: var(--pf-radius-s);
    background: color-mix(in srgb, var(--interactive-accent) 22%, var(--background-primary));
    pointer-events: none;
}
.ghost .when {
    color: var(--text-normal);
}
.ghost.short {
    flex-direction: row-reverse;
    align-items: center;
    justify-content: flex-end;
    gap: 6px;
    padding-block: 0;
}
.ghost.short .when {
    flex: none;
}
.block.fresh {
    animation: settle 0.9s var(--pf-ease-out);
}
@keyframes settle {
    from {
        background: color-mix(in srgb, var(--interactive-accent) 45%, var(--background-primary));
    }
}
@media (prefers-reduced-motion: reduce) {
    .block.fresh {
        animation: none;
    }
}
</style>
