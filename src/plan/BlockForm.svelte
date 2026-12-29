<script lang="ts">
import { onMount } from 'svelte'
import { settings } from '../stores'
import type PlanService from './PlanService'
import type { DayBlock, NewBlock } from './PlanService'
import { blockLabel, formatLength, formatTime, parseTime, pomodorosIn, SNAP } from './PlanModel'
import { clock } from '../tasks/dates'

export let plan: PlanService
export let draft: NewBlock
export let block: DayBlock | undefined = undefined
export let close: () => void

/** A block id at the end of the line is not part of what is being edited. */
const [, written = '', blockId = ''] = (block?.text ?? draft.text ?? '').match(/^(.*?)(\s+\^[\w-]+)?\s*$/) ?? []
const linked = !!draft.task || !!block?.link
const name = block?.label ?? blockLabel(draft.task?.description ?? '')

let text = written
let date = draft.date
let start = formatTime(draft.start)
let minutes = draft.minutes
let field: HTMLInputElement
let saving = false

$: at = parseTime(start)
$: valid = at !== null && /^\d{4}-\d{2}-\d{2}$/.test(date) && (linked || !!text.trim())
$: lengths = [...new Set([...Array.from({ length: 16 }, (_, i) => (i + 1) * SNAP), 300, 360, 420, 480, minutes])].sort((a, b) => a - b)

$: rounds = pomodorosIn(minutes, $settings.workLen, $settings.breakLen)

async function save() {
    if (!valid || at === null || saving) return
    saving = true
    const ok = block
        ? await plan.change(block, { start: at, end: at + minutes, ...(linked ? {} : { text: `${text.trim()}${blockId}` }) }, date)
        : await plan.add({ date, start: at, minutes, task: draft.task, text })
    saving = false
    if (ok) close()
}

function act(run: () => unknown) {
    close()
    void run()
}

onMount(() => {
    if (!linked) field?.focus()
})
</script>

<form class="form" on:submit|preventDefault={save}>
    {#if linked}
        <p class="task">{name}</p>
    {:else}
        <label class="wide">
            <span>What</span>
            <input type="text" bind:this={field} bind:value={text} placeholder="Write, call, read…" enterkeyhint="done" />
        </label>
    {/if}
    <label>
        <span>Starts</span>
        <input type="time" bind:value={start} required />
    </label>
    <label>
        <span>Length</span>
        <select class="dropdown" bind:value={minutes}>
            {#each lengths as m (m)}<option value={m}>{formatLength(m)}</option>{/each}
        </select>
    </label>
    <label>
        <span>Day</span>
        <input type="date" bind:value={date} required />
    </label>
    <p class="until" aria-live="polite">{at === null ? '' : `Until ${clock(at + minutes)}${rounds ? `, room for ${rounds} pomodoro${rounds === 1 ? '' : 's'}` : ''}`}</p>

    <div class="actions">
        {#if block}
            <button type="button" class="mod-warning" on:click={() => act(() => block && plan.remove(block))}>Remove</button>
            <button type="button" on:click={() => act(() => block && plan.openNote(block))}>Open note</button>
            {#if !block.done}
                {#if block.task || block.checked !== null}
                    <button type="button" on:click={() => act(() => block && plan.setDone(block, true))}>Finish</button>
                {/if}
                <button type="button" on:click={() => act(() => block && plan.focus(block))}>Start focus</button>
            {/if}
        {/if}
        <button type="submit" class="mod-cta" disabled={!valid || saving}>{block ? 'Save' : 'Add to plan'}</button>
    </div>
</form>

<style>
.form {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(150px, 1fr));
    gap: var(--pf-space-3) var(--pf-space-4);
}
label {
    display: grid;
    gap: var(--pf-space-1);
    min-width: 0;
}
label span {
    color: var(--text-muted);
    font-size: var(--pf-text-sub);
}
.wide,
.task,
.until,
.actions {
    grid-column: 1 / -1;
}
.task {
    margin: 0;
    font-size: var(--font-ui-medium, 1rem);
    overflow-wrap: anywhere;
}
.until {
    margin: 0;
    min-height: 1.4em;
    color: var(--text-muted);
    font-size: var(--pf-text-sub);
    font-variant-numeric: tabular-nums;
}
input,
select {
    width: 100%;
}
.actions {
    display: flex;
    flex-wrap: wrap;
    justify-content: flex-end;
    gap: var(--pf-space-2);
}
.actions .mod-warning {
    margin-right: auto;
}
:global(body.is-mobile) :is(input, select) {
    /* iOS zooms the page into any field under 16px */
    font-size: max(16px, 1em);
    min-height: 44px;
}
:global(body.is-mobile) .actions button {
    min-height: 44px;
}
</style>
