<script lang="ts">
import { gamificationStore, pluginInstance, clockMinute, settings } from '../stores'
import { renderGrove } from '../render/VillageScene'
import { plantedTreeSvg } from '../assets/floraAssets'
import { getSpecies } from '../assets/floraCatalog'
import { addDays, dateKey, parseDateKey } from '../services/Progression'
import type { PlantedTree } from '../types/forest'
import Icon from '../tasks/Icon.svelte'

export let full = false

const sceneId = `pfg${Math.random().toString(36).slice(2, 7)}`

$: todayKey = dateKey($clockMinute)
let selectedDateKey = dateKey()
// Left open past midnight, a grove showing today moves on with the day
let lastToday = selectedDateKey
$: if (todayKey !== lastToday) {
    if (selectedDateKey === lastToday) selectedDateKey = todayKey
    lastToday = todayKey
}
let focusTreeId: string | null = null

$: log = $gamificationStore.dailyLogs[selectedDateKey]
$: trees = log?.trees || []
$: grown = trees.filter((t) => t.status === 'mature').length
$: young = trees.filter((t) => t.status === 'young').length
$: withered = trees.filter((t) => t.status === 'withered').length
$: skySlot = Math.floor($clockMinute.getTime() / 300_000)
$: sceneHtml = renderGrove(trees, $gamificationStore.activeBiome, { date: new Date(skySlot * 300_000), idPrefix: sceneId, still: $settings.lowFps })
$: focusTree = trees.find((t) => t.id === focusTreeId) || null

// Last 4 weeks, oldest first, for the activity strip
$: weeks = Array.from({ length: 28 }, (_, i) => {
    const key = addDays(todayKey, i - 27)
    const l = $gamificationStore.dailyLogs[key]
    return { key, count: l?.completedPomodoros || 0 }
})
$: goal = $settings.dailyGoal || 4

function go(offset: number) {
    selectedDateKey = addDays(selectedDateKey, offset)
    focusTreeId = null
}

function label(key: string): string {
    if (key === todayKey) return 'Today'
    if (key === addDays(todayKey, -1)) return 'Yesterday'
    return parseDateKey(key).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' })
}

function onSceneClick(e: MouseEvent) {
    const el = (e.target as Element).closest('[data-item]')
    focusTreeId = el ? el.getAttribute('data-item') : null
}

function open(tree: PlantedTree) {
    if (tree.notePath) pluginInstance?.app.workspace.openLinkText(tree.notePath, '')
}

function time(t: PlantedTree) {
    return new Date(t.plantedAt).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })
}

function heat(count: number): number {
    return count === 0 ? 0 : Math.min(4, Math.ceil((count / goal) * 4))
}
</script>

<div class="pf-grove" class:full>
    <div class="nav">
        <button class="arrow" on:click={() => go(-1)} aria-label="Previous day">‹</button>
        <div class="date">
            <strong>{label(selectedDateKey)}</strong>
            {#if selectedDateKey !== todayKey}
                <button class="today" on:click={() => { selectedDateKey = todayKey; focusTreeId = null }}>Today</button>
            {/if}
        </div>
        <button class="arrow" on:click={() => go(1)} disabled={selectedDateKey >= todayKey} aria-label="Next day">›</button>
    </div>

    <div class="summary">
        <div><span class="num">{log?.totalMinutes || 0}m</span><span class="lbl">focused</span></div>
        <div><span class="num grown">{grown}</span><span class="lbl">trees</span></div>
        {#if young}<div><span class="num grown">{young}</span><span class="lbl" title="Harvested early: the task was done before the timer ended">early</span></div>{/if}
        <div><span class="num">{log?.tasksCompleted || 0}</span><span class="lbl">tasks</span></div>
        {#if withered}<div><span class="num wither">{withered}</span><span class="lbl">withered</span></div>{/if}
    </div>

    <!-- Pointer shortcut only: the list below is the keyboard and screen-reader path to every tree -->
    <!-- svelte-ignore a11y-click-events-have-key-events a11y-no-static-element-interactions -->
    <div class="island" on:click={onSceneClick}>
        {@html sceneHtml}
        {#if trees.length === 0}
            <div class="empty-note">
                {selectedDateKey === todayKey ? 'Your grove is waiting. Start a focus session to plant today’s first tree.' : 'A quiet day — rest is part of the rhythm.'}
            </div>
        {/if}
    </div>

    {#if focusTree}
        {@const sp = getSpecies(focusTree.speciesId)}
        <!-- A button only when there is a note to open -->
        <svelte:element
            this={focusTree.notePath ? 'button' : 'div'}
            class="tree-card"
            class:link={!!focusTree.notePath}
            role={focusTree.notePath ? undefined : 'group'}
            on:click={() => focusTree && open(focusTree)}>
            <span class="tc-art">{@html plantedTreeSvg(focusTree)}</span>
            <span class="tc-body">
                <strong>{focusTree.status === 'withered' ? `Withered ${sp?.name || ''}` : focusTree.status === 'young' ? `Young ${sp?.name || ''} · harvested early` : sp?.name}</strong>
                <span class="tc-meta">{time(focusTree)} · {focusTree.durationMinutes}m</span>
                {#if focusTree.taskText}<span class="task"><Icon name="check" size={12} />{focusTree.taskText}</span>{/if}
                {#if focusTree.notePath}<span class="note"><Icon name="file-text" size={12} />Open {focusTree.notePath.split('/').pop()?.replace(/\.md$/, '')}</span>{/if}
            </span>
        </svelte:element>
    {/if}

    {#if trees.length}
        <div class="list">
            {#each [...trees].reverse() as t (t.id)}
                <div class="row-line">
                    <button class="row {t.status}" class:active={t.id === focusTreeId} aria-pressed={t.id === focusTreeId} on:click={() => (focusTreeId = t.id)} on:dblclick={() => open(t)}>
                        <span class="r-art">{@html plantedTreeSvg(t)}</span>
                        <span class="r-time">{time(t)}</span>
                        <span class="r-text">{t.taskText || t.notePath?.split('/').pop()?.replace(/\.md$/, '') || getSpecies(t.speciesId)?.name}</span>
                        <span class="r-dur">{t.durationMinutes}m</span>
                    </button>
                    <!-- Double-click is pointer-only: the selected row also gets a visible way in -->
                    {#if t.id === focusTreeId && t.notePath}
                        <button class="open-note" on:click={() => open(t)}>Open note</button>
                    {/if}
                </div>
            {/each}
        </div>
    {/if}

    <div class="heat">
        <div class="heat-head"><span>Last 4 weeks</span><span class="muted">goal {goal}/day</span></div>
        <div class="heat-grid">
            {#each weeks as d (d.key)}
                <button
                    class="cell h{heat(d.count)}"
                    class:sel={d.key === selectedDateKey}
                    aria-label="{label(d.key)}: {d.count} pomodoro{d.count === 1 ? '' : 's'}"
                    aria-pressed={d.key === selectedDateKey}
                    on:click={() => { selectedDateKey = d.key; focusTreeId = null }}></button>
            {/each}
        </div>
    </div>
</div>

<style>
.pf-grove {
    display: flex;
    flex-direction: column;
    gap: var(--pf-space-3);
}
.nav {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 2px;
    border-radius: var(--pf-radius-m);
    background: var(--pf-surface-raised);
}
.arrow {
    min-width: 32px;
    height: 28px;
    background: none;
    box-shadow: none;
    border: none;
    font-size: 1.2rem;
    line-height: 1;
    padding: 0 var(--pf-space-2);
    border-radius: var(--pf-radius-s);
    cursor: pointer;
    color: var(--text-muted);
}
.arrow:hover:not(:disabled) { color: var(--text-normal); background: var(--background-modifier-hover); }
.arrow:disabled { opacity: 0.3; cursor: default; }
.date { display: flex; gap: var(--pf-space-2); align-items: center; font-size: var(--pf-text-sub); }
.today { height: 22px; font-size: var(--pf-text-caption); padding: 0 var(--pf-space-2); }
:global(.is-mobile) .arrow, :global(.is-mobile) .today, :global(.is-mobile) .open-note { height: 44px; min-width: 44px; }
.summary {
    display: flex;
    justify-content: space-around;
    text-align: center;
}
.summary div { display: flex; flex-direction: column; }
.num { font-size: 1.15rem; font-weight: 700; font-variant-numeric: tabular-nums; letter-spacing: -0.01em; }
/* Growth green, pulled toward the text colour so it keeps its contrast on light and dark */
.num.grown { color: var(--pf-growth-text); }
.num.wither { color: var(--text-muted); }
.lbl { font-size: var(--pf-text-caption); color: var(--text-muted); }
.island {
    position: relative;
    border-radius: var(--pf-radius-l);
    overflow: hidden;
    border: 1px solid var(--pf-hairline);
}
.full .island { max-width: 560px; margin: 0 auto; width: 100%; }
.empty-note {
    position: absolute;
    left: 10px;
    right: 10px;
    bottom: 10px;
    padding: 6px 10px;
    font-size: var(--pf-text-footnote);
    text-align: center;
    border-radius: var(--pf-radius-m);
    color: #fff;
    background: rgba(20, 24, 22, 0.65);
}
.tree-card {
    display: flex;
    gap: var(--pf-space-3);
    align-items: center;
    width: 100%;
    height: auto;
    padding: var(--pf-space-2) var(--pf-space-3);
    border-radius: var(--pf-radius-l);
    text-align: left;
    font: inherit;
    color: inherit;
    background: var(--pf-surface-raised);
    border: 1px solid var(--pf-hairline);
    box-shadow: none;
}
.tree-card.link { cursor: pointer; }
.tree-card.link:hover { border-color: var(--background-modifier-border-hover, var(--pf-hairline)); }
.tc-art { width: 48px; height: 48px; flex-shrink: 0; }
.tc-art :global(svg), .r-art :global(svg) { width: 100%; height: 100%; display: block; }
.tc-body { display: flex; flex-direction: column; gap: 2px; font-size: var(--pf-text-footnote); min-width: 0; }
.tc-body > span { display: flex; align-items: center; gap: var(--pf-space-1); color: var(--text-muted); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.tc-meta { font-variant-numeric: tabular-nums; }
.tc-body .note { color: var(--text-accent); }
.list { display: flex; flex-direction: column; gap: 2px; max-height: 220px; overflow-y: auto; }
.row {
    display: flex;
    align-items: center;
    gap: var(--pf-space-2);
    width: 100%;
    height: auto;
    min-height: 30px;
    padding: 3px var(--pf-space-2);
    border-radius: var(--pf-radius-s);
    font-size: var(--pf-text-footnote);
    text-align: left;
    color: inherit;
    background: transparent;
    border: none;
    box-shadow: none;
    cursor: pointer;
}
.row-line { display: flex; align-items: center; gap: var(--pf-space-1); }
.open-note { flex: none; height: 26px; padding: 0 var(--pf-space-2); font-size: var(--pf-text-caption); }
.row:hover, .row.active { background: var(--background-modifier-hover); }
.row:focus-visible { outline: 2px solid var(--interactive-accent); outline-offset: -2px; }
.row.withered { opacity: 0.6; }
.r-art { width: 22px; height: 22px; flex-shrink: 0; }
.r-time { color: var(--pf-text-tertiary); font-variant-numeric: tabular-nums; }
.r-text { flex: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.r-dur { color: var(--text-muted); font-variant-numeric: tabular-nums; }
.heat { padding: var(--pf-space-2) var(--pf-space-3) var(--pf-space-3); border-radius: var(--pf-radius-l); background: var(--pf-surface-raised); }
.heat-head { display: flex; justify-content: space-between; font-size: var(--pf-text-footnote); font-weight: 600; margin-bottom: var(--pf-space-2); }
.muted { color: var(--text-muted); font-weight: 400; font-variant-numeric: tabular-nums; }
.heat-grid { display: grid; grid-template-columns: repeat(14, 1fr); gap: 3px; }
.cell {
    aspect-ratio: 1;
    height: auto;
    padding: 0;
    border-radius: 3px;
    border: none;
    box-shadow: none;
    cursor: pointer;
    background: var(--background-modifier-border);
}
/* Four steps of the growth colour, so the strip follows the theme */
.cell.h1 { background: color-mix(in srgb, var(--pf-growth) 30%, var(--background-modifier-border)); }
.cell.h2 { background: color-mix(in srgb, var(--pf-growth) 55%, var(--background-modifier-border)); }
.cell.h3 { background: color-mix(in srgb, var(--pf-growth) 80%, var(--background-modifier-border)); }
.cell.h4 { background: var(--pf-growth); }
.cell.sel { outline: 2px solid var(--text-normal); outline-offset: 1px; }
.cell:focus-visible { outline: 2px solid var(--interactive-accent); outline-offset: 1px; }
</style>
