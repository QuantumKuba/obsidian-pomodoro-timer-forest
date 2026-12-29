<script lang="ts">
import { tick } from 'svelte'
import { flip } from 'svelte/animate'
import { Menu } from 'obsidian'
import type { BoardCard, BoardLane } from './BoardModel'
import type { BoardCardMemory, BoardLaneRole } from '../types/forest'
import { showMenu as openMenu, type BoardContext, type FocusInfo } from './context'
import type { CardDragger, CardPlace, DragState } from './dnd'
import Card from './Card.svelte'
import CardEditor from './CardEditor.svelte'
import Icon from '../tasks/Icon.svelte'

export let lane: BoardLane
export let role: BoardLaneRole
export let ctx: BoardContext
export let dragger: CardDragger
export let drag: DragState | null = null
export let target: CardPlace | null = null
export let memory: Record<string, BoardCardMemory> = {}
export let dueOf: (card: BoardCard) => string
export let focusKey: string | null = null
export let focus: FocusInfo | null = null
export let bursts: Record<string, { coins: number; xp: number }> = {}
export let editing: { key: string } | null = null
/** Cards that match the search; null when not searching. */
export let matches: ((card: BoardCard) => boolean) | null = null
export let collapsed = false
export let composeAtTop = false
export let kanbanDates = false
export let dateSettings: Record<string, unknown> | undefined = undefined
export let boardTags: string[] = []
export let activeTagFilter = ''
export let laneCount = 1

let laneEl: HTMLElement
let addButton: HTMLButtonElement
let composing = false
let renaming = false
let titleDraft = ''
let titleInput: HTMLInputElement

$: shown = matches ? lane.cards.filter(matches) : lane.cards
$: hiddenCount = lane.cards.length - shown.length
$: draggingHere = !!drag && target?.lane === lane.index
$: fromHere = !!drag && drag.from.lane === lane.index
$: count = lane.cards.length - (fromHere && target?.lane !== lane.index ? 1 : 0) + (draggingHere && !fromHere ? 1 : 0)
$: limit = lane.maxItems
$: over = limit > 0 && count > limit
$: full = limit > 0 && count === limit
$: doneCount = role === 'done' ? lane.cards.length : 0
/** A card's position counted without the card being dragged, as drop targets are. */
$: posOf = (i: number) => (fromHere && drag && i > drag.from.index ? i - 1 : i)
$: endPos = lane.cards.length - (fromHere ? 1 : 0)

const ROLE_LABEL: Record<BoardLaneRole, string> = { backlog: 'To do', active: 'In progress', done: 'Done' }
const ROLE_ICON = { backlog: 'circle-dashed', active: 'circle-half', done: 'check-circle' } as const
const EMPTY: Record<BoardLaneRole, string> = {
    backlog: 'Nothing waiting here.',
    active: 'Pull a card in when you are ready to start it.',
    done: 'Finished cards land here.',
}

async function closeComposer() {
    // Closed from inside, the keyboard goes back to the button that opened it
    const inside = !!laneEl?.querySelector('.composer:focus-within')
    composing = false
    await tick()
    if (inside) addButton?.focus()
}

async function startRename() {
    titleDraft = lane.title
    renaming = true
    await tick()
    titleInput?.select()
}

function finishRename(save: boolean) {
    if (!renaming) return
    renaming = false
    if (save) ctx.view.renameLane(lane.index, titleDraft)
}

function showMenu(e: MouseEvent | KeyboardEvent) {
    const view = ctx.view
    const menu = new Menu()
    for (const r of ['backlog', 'active', 'done'] as BoardLaneRole[]) {
        menu.addItem((i) =>
            i
                .setTitle(r === 'backlog' ? 'Lane for cards to do' : r === 'active' ? 'Lane for cards in progress' : 'Lane for finished cards')
                .setIcon(r === 'backlog' ? 'circle-dashed' : r === 'active' ? 'loader' : 'check-circle-2')
                .setChecked(role === r)
                .setSection('role')
                .onClick(() => view.setLaneRole(lane.index, r)),
        )
    }
    menu.addItem((i) => i.setTitle('Rename').setIcon('pencil').setSection('lane').onClick(() => void startRename()))
    menu.addItem((i) =>
        i
            .setTitle(limit ? `Card limit: ${limit}…` : 'Set a card limit…')
            .setIcon('gauge')
            .setSection('lane')
            .onClick(() => view.askLaneLimit(lane.index)),
    )
    menu.addItem((i) => i.setTitle('Collapse').setIcon('chevrons-left').setSection('lane').onClick(() => view.toggleCollapsed(lane.index)))
    if (lane.cards.length > 1) {
        menu.addItem((i) => i.setTitle('Sort by due date').setIcon('calendar').setSection('sort').onClick(() => view.sortLane(lane.index, 'due')))
        menu.addItem((i) => i.setTitle('Sort by priority').setIcon('flag').setSection('sort').onClick(() => view.sortLane(lane.index, 'priority')))
    }
    if (lane.index > 0) menu.addItem((i) => i.setTitle('Move left').setIcon('arrow-left').setSection('move').onClick(() => view.moveLane(lane.index, lane.index - 1)))
    if (lane.index < laneCount - 1)
        menu.addItem((i) => i.setTitle('Move right').setIcon('arrow-right').setSection('move').onClick(() => view.moveLane(lane.index, lane.index + 1)))
    menu.addItem((i) => i.setTitle('Delete lane').setIcon('trash-2').setSection('danger').onClick(() => view.deleteLane(lane.index)))
    openMenu(menu, e)
}

function onTitleKey(e: KeyboardEvent) {
    if (e.key === 'Enter') {
        e.preventDefault()
        finishRename(true)
    } else if (e.key === 'Escape') {
        e.preventDefault()
        finishRename(false)
    }
}
</script>

{#if collapsed}
    <section class="pf-lane collapsed {role}" data-lane={lane.index} aria-label="{lane.title} (collapsed)">
        <button class="expand" title="Expand {lane.title}" on:click={() => ctx.view.toggleCollapsed(lane.index)}>
            <span class="role-icon"><Icon name={ROLE_ICON[role]} size={13} /></span>
            <span class="v-title">{lane.title}</span>
            <span class="v-count">{lane.cards.length}</span>
        </button>
    </section>
{:else}
    <section bind:this={laneEl} class="pf-lane {role}" class:over class:drop={draggingHere} data-lane={lane.index} aria-label={lane.title}>
        <!-- svelte-ignore a11y-no-static-element-interactions -->
        <header class="lane-head" on:contextmenu|preventDefault={showMenu}>
            <span class="role-icon" title={ROLE_LABEL[role]}><Icon name={ROLE_ICON[role]} size={14} /></span>
            {#if renaming}
                <input
                    bind:this={titleInput}
                    bind:value={titleDraft}
                    class="title-input"
                    aria-label="Lane title"
                    on:keydown={onTitleKey}
                    on:blur={() => finishRename(true)}
                />
            {:else}
                <!-- svelte-ignore a11y-no-noninteractive-element-interactions -->
                <h3 class="title" title="Double-click to rename" on:dblclick={startRename}>{lane.title}</h3>
            {/if}
            <span class="count" class:full class:over title={limit ? `${count} of ${limit} cards — keep this lane within its limit` : `${count} cards`}>
                {#if over}<Icon name="alert" size={10} />{/if}{count}{#if limit}<span class="of" aria-hidden="true">/{limit}</span><span class="pf-sr-only"> of {limit}{over ? ', over the limit' : full ? ', at the limit' : ''}</span>{/if}
            </span>
            <button class="lane-btn" aria-label="Lane options" on:click={showMenu}>
                <Icon name="more" size={15} />
            </button>
        </header>
        {#if limit}
            <!-- One slot per card the lane may hold: how much room is left reads at a glance -->
            <div class="wip" class:slots={limit <= 12} aria-hidden="true">
                {#if limit <= 12}
                    {#each Array(limit) as _, i}<span class="slot-pip" class:on={i < count}></span>{/each}
                {:else}
                    <div class="wip-fill" style="width:{Math.min(100, (count / limit) * 100)}%"></div>
                {/if}
            </div>
        {/if}

        {#if composing && composeAtTop}
            <div class="composer top">
                <CardEditor {ctx} {kanbanDates} {dateSettings} {boardTags} {activeTagFilter} keepOpen onSave={(t) => ctx.view.addCard(lane.index, t, 'top')} onClose={closeComposer} />
            </div>
        {/if}

        <div class="pf-lane-body">
            <!-- An edited card's slot stays the same one when the card's key changes under it -->
            {#each shown as card, i (editing?.key === card.key ? editing : card.key)}
                <div class="slot" class:gone={drag?.key === card.key} animate:flip={{ duration: drag ? 0 : 180 }}>
                    {#if draggingHere && target?.index === posOf(card.index) && card.key !== drag?.key}
                        <div class="placeholder" style="height:{drag?.height ?? 40}px"></div>
                    {/if}
                    {#if editing?.key === card.key}
                        <CardEditor {card} {ctx} {kanbanDates} {dateSettings} {boardTags} {activeTagFilter} onSave={(t, before) => ctx.view.updateCard(card, before, t)} onClose={() => editing?.key === card.key && ctx.edit('')} />
                    {:else}
                        <Card
                            {card}
                            {role}
                            {ctx}
                            {dragger}
                            due={dueOf(card)}
                            since={memory[card.key]?.since}
                            dragged={drag?.key === card.key}
                            focus={focusKey === card.key ? focus : null}
                            burst={bursts[card.key] ?? null}
                            canDrag={!matches}
                        />
                    {/if}
                </div>
            {/each}
            {#if draggingHere && target?.index === endPos}
                <div class="placeholder" style="height:{drag?.height ?? 40}px"></div>
            {/if}
            {#if lane.cards.length === 0 && !draggingHere && !composing}
                <p class="empty">{EMPTY[role]}</p>
            {:else if hiddenCount > 0 && shown.length === 0}
                <p class="empty">No cards here match.</p>
            {/if}
        </div>

        {#if composing && !composeAtTop}
            <div class="composer">
                <CardEditor {ctx} {kanbanDates} {dateSettings} {boardTags} {activeTagFilter} keepOpen onSave={(t) => ctx.view.addCard(lane.index, t, 'bottom')} onClose={closeComposer} />
            </div>
        {/if}
        <footer class="lane-foot">
            {#if !composing}
                <button bind:this={addButton} class="add" on:click={() => (composing = true)}><Icon name="plus" size={13} />Add a card</button>
            {/if}
            {#if role === 'done' && doneCount > 0 && !composing}
                <button class="archive" title="Move this lane's cards to the archive" on:click={() => ctx.view.archiveFinished()}>
                    <Icon name="archive" size={12} />Archive
                </button>
            {/if}
        </footer>
    </section>
{/if}

<style>
.pf-lane {
    flex: none;
    display: flex;
    flex-direction: column;
    width: var(--pf-lane-w);
    max-height: 100%;
    border-radius: 14px;
    background: var(--pf-lane-bg);
    border: 1px solid var(--pf-lane-border);
    transition: background-color 0.15s, border-color 0.15s;
}
.pf-lane.drop {
    border-color: color-mix(in srgb, var(--interactive-accent) 45%, var(--pf-lane-border));
    background: color-mix(in srgb, var(--interactive-accent) 4%, var(--pf-lane-bg));
}
.lane-head {
    display: flex;
    align-items: center;
    gap: 7px;
    padding: 10px 8px 8px 12px;
}
.role-icon {
    display: inline-flex;
    color: var(--pf-text-tertiary);
}
.active .role-icon {
    color: var(--interactive-accent);
}
.done .role-icon {
    color: var(--pf-growth-text);
}
.title {
    flex: 1;
    min-width: 0;
    margin: 0;
    font-size: 0.86rem;
    font-weight: 650;
    letter-spacing: 0.005em;
    color: var(--text-normal);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
    cursor: default;
}
.title-input {
    flex: 1;
    min-width: 0;
    height: 24px;
    padding: 0 6px;
    font-size: 0.86rem;
    font-weight: 650;
}
.count {
    flex: none;
    min-width: 22px;
    height: 20px;
    padding: 0 7px;
    display: inline-grid;
    place-items: center;
    grid-auto-flow: column;
    border-radius: 99px;
    font-size: 0.7rem;
    font-weight: 700;
    font-variant-numeric: tabular-nums;
    color: var(--text-muted);
    background: var(--background-modifier-hover);
}
.count :global(.pf-icon) {
    margin-right: 3px;
}
.count .of {
    font-weight: 500;
    color: var(--pf-text-tertiary);
}
.count.full {
    color: var(--text-normal);
}
.count.over {
    color: var(--pf-warn-text);
    background: color-mix(in srgb, var(--color-orange) 16%, transparent);
}
.count.over .of {
    color: inherit;
}
.lane-btn {
    flex: none;
    display: inline-grid;
    place-items: center;
    width: 26px;
    height: 26px;
    padding: 0;
    border: none;
    border-radius: 7px;
    box-shadow: none;
    background: transparent;
    color: var(--pf-text-tertiary);
    cursor: pointer;
}
.lane-btn:hover {
    background: var(--background-modifier-hover);
    color: var(--text-normal);
}
.wip {
    display: flex;
    gap: 3px;
    height: 3px;
    margin: -2px 12px 8px;
    border-radius: 2px;
    background: var(--background-modifier-border);
    overflow: hidden;
}
.wip.slots {
    background: none;
}
.slot-pip {
    flex: 1;
    border-radius: 2px;
    background: var(--background-modifier-border);
    transition: background-color var(--pf-dur-base) var(--pf-ease-out);
}
.slot-pip.on,
.wip-fill {
    background: var(--text-muted);
}
.wip-fill {
    height: 100%;
    transition: width var(--pf-dur-base) var(--pf-ease-out);
}
.over .slot-pip,
.over .wip-fill {
    background: var(--color-orange);
}

.pf-lane-body {
    flex: 1 1 auto;
    min-height: 40px;
    display: flex;
    flex-direction: column;
    gap: 7px;
    padding: 2px 8px 6px;
    overflow-y: auto;
    /* Up and down only: contained sideways too, a swipe that starts on a card would not reach the lanes */
    overscroll-behavior-y: contain;
}
.slot {
    display: flex;
    flex-direction: column;
    gap: 7px;
}
.slot.gone {
    display: none;
}
.placeholder {
    flex: none;
    border-radius: 10px;
    border: 1.5px dashed color-mix(in srgb, var(--interactive-accent) 55%, transparent);
    background: color-mix(in srgb, var(--interactive-accent) 6%, transparent);
}
.empty {
    margin: 2px 0 4px;
    padding: 14px 10px;
    border: 1px dashed var(--background-modifier-border);
    border-radius: 10px;
    font-size: 0.74rem;
    line-height: 1.4;
    text-align: center;
    color: var(--pf-text-tertiary);
}
.composer {
    padding: 0 8px 4px;
}
.composer.top {
    padding: 0 8px 8px;
}
.lane-foot {
    display: flex;
    align-items: center;
    gap: 4px;
    padding: 2px 8px 8px;
}
.add,
.archive {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    height: 28px;
    padding: 0 8px;
    border: none;
    border-radius: 8px;
    box-shadow: none;
    background: transparent;
    color: var(--text-muted);
    font-size: 0.78rem;
    cursor: pointer;
}
.add {
    flex: 1;
}
.add:hover,
.archive:hover {
    background: var(--background-modifier-hover);
    color: var(--text-normal);
}
.archive {
    flex: none;
}

/* A mouse can drag the board sideways by whatever is not a card or a control (pan.ts) */
:global(.pf-lanes.can-pan),
:global(.pf-lanes.can-pan) .title {
    cursor: grab;
}
.slot,
.composer {
    cursor: auto;
}
/* Snapping would jump to a lane before a pan has settled on it */
:global(.pf-lanes.panning) {
    scroll-snap-type: none !important;
}

/* Collapsed: a narrow strip with the title running down it */
.pf-lane.collapsed {
    width: 42px;
}
.expand {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 10px;
    height: 100%;
    min-height: 160px;
    padding: 12px 0;
    border: none;
    border-radius: 14px;
    box-shadow: none;
    background: transparent;
    color: var(--text-muted);
    cursor: pointer;
}
.expand:hover {
    background: var(--background-modifier-hover);
}
.v-title {
    writing-mode: vertical-rl;
    font-size: 0.82rem;
    font-weight: 650;
    color: var(--text-normal);
    white-space: nowrap;
}
.v-count {
    font-size: 0.7rem;
    font-weight: 700;
    color: var(--pf-text-tertiary);
}

/* Narrow board: the lane tab above already names the lane and counts its cards, so screen readers alone get them here */
:global(.pf-board.narrow) .lane-head .title,
:global(.pf-board.narrow) .lane-head .count {
    position: absolute;
    width: 1px;
    height: 1px;
    margin: -1px;
    padding: 0;
    overflow: hidden;
    clip-path: inset(50%);
    white-space: nowrap;
}
:global(.pf-board.narrow) .lane-btn {
    margin-left: auto;
}

/* Touch screens */
:global(body.is-mobile) .lane-head {
    padding: 11px 8px 9px 12px;
}
:global(body.is-mobile) .lane-btn {
    width: 44px;
    height: 44px;
    margin: -8px -4px -8px 0;
}
:global(body.is-mobile) .add,
:global(body.is-mobile) .archive {
    height: 44px;
    font-size: 0.84rem;
}
:global(body.is-mobile) .pf-lane-body {
    gap: 8px;
}
:global(body.is-mobile) .slot {
    gap: 8px;
}
</style>
