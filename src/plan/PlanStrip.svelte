<script lang="ts">
import type Timer from '../Timer'
import type TaskTracker from '../TaskTracker'
import { clockMinute, pluginInstance, todayBlocks } from '../stores'
import { clock } from '../tasks/dates'
import Icon from '../tasks/Icon.svelte'

/** The block planned for now, or the next one, under the timer. */

export let timer: Timer
export let tracker: TaskTracker

const plugin = pluginInstance!

$: minute = $clockMinute.getHours() * 60 + $clockMinute.getMinutes()
$: open = $todayBlocks.filter((b) => !b.done && b.end > minute)
$: block = open.find((b) => b.start <= minute) ?? open[0]
$: current = !!block && block.start <= minute
$: working = $timer.inSession && $timer.mode === 'WORK'
$: onIt = working && !!block && !!plugin.plan?.isFocused(block, $tracker.task)
$: done = $todayBlocks.filter((b) => b.done).length
</script>

<div class="strip">
    <button class="plan" aria-label="Open the day plan" on:click={() => void plugin.activatePlanView()}>
        <Icon name="clock" size={13} />
        {#if block}
            <span class="when">{current ? `Until ${clock(block.end)}` : clock(block.start)}</span>
            <span class="what">{block.label}</span>
        {:else}
            <span class="what quiet">{$todayBlocks.length ? `Day plan: ${done} of ${$todayBlocks.length} done` : 'Plan your day'}</span>
        {/if}
    </button>
    {#if block && !onIt}
        <button class="go" aria-label="Focus on {block.label}" on:click={() => void plugin.plan?.focus(block)}><Icon name="play" size={11} filled /></button>
    {/if}
</div>

<style>
.strip {
    display: flex;
    align-items: center;
    width: 100%;
    max-width: 340px;
    margin: 0 auto;
    border-radius: var(--pf-radius-m);
    background: var(--pf-surface-raised);
}
button {
    border: none;
    box-shadow: none;
    background: transparent;
    color: var(--text-muted);
    height: 32px;
}
button:hover {
    color: var(--text-normal);
}
.plan {
    flex: 1;
    min-width: 0;
    display: flex;
    align-items: center;
    justify-content: flex-start;
    gap: 7px;
    padding: 0 10px;
    font-size: var(--pf-text-sub);
}
.when {
    flex: none;
    font-variant-numeric: tabular-nums;
}
.what {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    color: var(--text-normal);
    font-weight: 500;
}
.what.quiet {
    color: var(--text-muted);
    font-weight: 400;
}
.go {
    flex: none;
    width: 34px;
    padding: 0;
    display: inline-grid;
    place-items: center;
}
:global(body.is-mobile) button {
    height: 44px;
}
:global(body.is-mobile) .go {
    width: 44px;
}
</style>
