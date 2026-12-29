<script lang="ts">
import { Notice } from 'obsidian'
import { gamificationStore, pluginInstance, questBoard, levelInfo, clockMinute } from '../stores'
import { ICONS } from '../assets/floraAssets'
import { FLORA_SPECIES } from '../assets/floraCatalog'
import { ACHIEVEMENTS, CHEST_REWARD, dateKey, xpForLevel } from '../services/Progression'
import { generateStandaloneForestHtml } from '../services/HtmlExportService'
import CharterCard from './CharterCard.svelte'
import NeighboursCard from './NeighboursCard.svelte'
import HeartTreeCard from './HeartTreeCard.svelte'
import Icon from '../tasks/Icon.svelte'

export let full = false

const engine = pluginInstance?.forestEngine

$: g = $gamificationStore
$: board = $questBoard
$: allDone = !!board && board.quests.every((q) => q.claimed)
$: stats = g.lifetimeStats
// The three unearned achievements closest to done
$: nextUp = ACHIEVEMENTS.filter((a) => a.progress && !g.achievements.includes(a.id) && !a.check(g)) // met ones are awarded on the next game update
    .map((a) => {
        const [cur, target] = a.progress?.(g) ?? [0, 1]
        return { a, cur, target, ratio: Math.min(1, cur / Math.max(1, target)) }
    })
    .sort((x, y) => y.ratio - x.ratio)
    .slice(0, 3)
$: health = stats.treesGrown + stats.treesWithered > 0 ? Math.round((stats.treesGrown / (stats.treesGrown + stats.treesWithered)) * 100) : 100

function hoursUntilMidnight(now: Date): string {
    const mid = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1)
    const mins = Math.round((mid.getTime() - now.getTime()) / 60000)
    return mins > 90 ? `${Math.floor(mins / 60)}h left` : `${mins}m left`
}

function downloadHtml() {
    const html = generateStandaloneForestHtml(g, pluginInstance?.app.vault.getName())
    const url = URL.createObjectURL(new Blob([html], { type: 'text/html' }))
    const a = document.createElement('a')
    a.href = url
    a.download = `homestead-${dateKey()}.html`
    a.click()
    URL.revokeObjectURL(url)
    new Notice('Village snapshot downloaded')
}
</script>

<div class="pf-journey" class:full>
    <CharterCard />

    <HeartTreeCard />

    <section class="quests">
        <div class="sec-head">
            <h4>Today's quests</h4>
            <span class="muted">{hoursUntilMidnight($clockMinute)}</span>
        </div>
        {#if board}
            {#each board.quests as q (q.id)}
                <div class="quest" class:done={q.claimed}>
                    <span class="check" role="img" aria-label={q.claimed ? 'Done' : 'Not done'}>{#if q.claimed}<Icon name="check" size={11} />{/if}</span>
                    <div class="q-body">
                        <span class="q-title">{q.title}</span>
                        <div class="bar"><div class="fill" style="width:{Math.round((q.progress / q.target) * 100)}%"></div></div>
                    </div>
                    <span class="q-meta">{q.progress}/{q.target}</span>
                    <span class="q-reward" title="Reward, and a care item for your Heart Tree">+{q.rewardSunlight}{@html ICONS.sunlight} +{q.rewardCoins}{@html ICONS.coin}</span>
                </div>
            {/each}
            <button class="chest" class:ready={allDone && !board.chestClaimed} disabled={!allDone || board.chestClaimed} on:click={() => engine?.openDailyChest()}>
                <span class="chest-icon">{@html ICONS.chest}</span>
                {#if board.chestClaimed}
                    Chest opened — new quests at midnight
                {:else if allDone}
                    Open the daily chest · +{CHEST_REWARD.sunlight}{@html ICONS.sunlight} +{CHEST_REWARD.coins}{@html ICONS.coin}, a sapling and a find
                {:else}
                    Finish all three to open the daily chest
                {/if}
            </button>
        {:else}
            <p class="muted">Quests appear each morning.</p>
        {/if}
    </section>

    <NeighboursCard />

    <section>
        <div class="sec-head">
            <h4>Achievements</h4>
            <span class="muted">{g.achievements.length}/{ACHIEVEMENTS.length}</span>
        </div>
        {#if nextUp.length}
            <span class="eyebrow">Next up</span>
            {#each nextUp as n (n.a.id)}
                <div class="quest next">
                    <div class="q-body">
                        <span class="q-title">{n.a.title}</span>
                        <span class="next-desc">{n.a.description}</span>
                        <div class="bar"><div class="fill" style="width:{Math.round(n.ratio * 100)}%"></div></div>
                    </div>
                    <span class="q-meta">{Math.min(n.cur, n.target)}/{n.target}</span>
                </div>
            {/each}
        {/if}
        <details class="all-ach">
            <summary>All achievements · {g.achievements.length}/{ACHIEVEMENTS.length}</summary>
            <ul class="ach-grid">
                {#each ACHIEVEMENTS as a (a.id)}
                    {@const got = g.achievements.includes(a.id)}
                    <li class="ach" class:got title="Reward: {a.reward.sunlight} sunlight, {a.reward.coins} coins.">
                        <span class="ach-icon"><Icon name={got ? 'check-circle' : 'circle'} size={14} /></span>
                        <div class="ach-body">
                            <strong>{a.title}<span class="pf-sr-only">{got ? ' (earned)' : ' (locked)'}</span></strong>
                            <span>{a.description}</span>
                        </div>
                    </li>
                {/each}
            </ul>
        </details>
    </section>

    <section>
        <div class="sec-head"><h4>Lifetime</h4></div>
        <div class="stat-grid">
            <div class="stat"><b>{Math.floor(stats.totalFocusMinutes / 60)}h {stats.totalFocusMinutes % 60}m</b><span>focused</span></div>
            <div class="stat"><b>{stats.treesGrown}</b><span>trees grown</span></div>
            <div class="stat"><b>{stats.tasksCompleted}</b><span>tasks done</span></div>
            {#if stats.cardsCompleted}<div class="stat"><b>{stats.cardsCompleted}</b><span>board cards finished</span></div>{/if}
            <div class="stat"><b>{g.streak.longest}d</b><span>longest streak</span></div>
            <div class="stat"><b>{health}%</b><span>forest health</span></div>
            <div class="stat"><b>{stats.questsCompleted}</b><span>quests</span></div>
            <div class="stat"><b>{stats.breaksCompleted}</b><span>breaks taken</span></div>
            {#if stats.cropsHarvested}<div class="stat"><b>{stats.cropsHarvested}</b><span>crops harvested</span></div>{/if}
            {#if stats.requestsFulfilled}<div class="stat"><b>{stats.requestsFulfilled}</b><span>neighbours helped</span></div>{/if}
            <div class="stat"><b>{g.xp}</b><span>XP · next lvl at {xpForLevel($levelInfo.level + 1)}</span></div>
        </div>
    </section>

    <section>
        <div class="sec-head"><h4>Smart seeds</h4></div>
        <p class="muted small">A tag on the note or task you focus on picks the tree automatically (if you've unlocked it):</p>
        <div class="tags">
            {#each g.tagMappings as tm}
                {@const sp = FLORA_SPECIES.find((s) => s.id === tm.speciesId)}
                <span class="tag-chip" class:off={!g.unlockedSpecies.includes(tm.speciesId)}><code>{tm.tag}</code> → {sp?.name || tm.speciesId}</span>
            {/each}
        </div>
    </section>

    <section>
        <div class="sec-head"><h4>Share and export</h4></div>
        <div class="export">
            <button on:click={downloadHtml}>Download village snapshot (.html)</button>
            <button on:click={() => pluginInstance?.copyExportToClipboard()}>Copy dashboard JSON</button>
        </div>
    </section>
</div>

<style>
.pf-journey { display: flex; flex-direction: column; gap: var(--pf-space-5); }
.full.pf-journey { display: grid; grid-template-columns: repeat(auto-fill, minmax(min(100%, 340px), 1fr)); align-items: start; gap: var(--pf-space-4); }
section { display: flex; flex-direction: column; gap: var(--pf-space-2); }
.sec-head { display: flex; justify-content: space-between; align-items: baseline; padding: 0 2px; }
h4 { margin: 0; font-size: var(--pf-text-sub); font-weight: 600; }
.muted { color: var(--text-muted); font-size: var(--pf-text-footnote); font-variant-numeric: tabular-nums; }
.small { margin: 0; }
.quest {
    display: flex;
    align-items: center;
    gap: var(--pf-space-2);
    padding: var(--pf-space-2) var(--pf-space-3);
    border-radius: var(--pf-radius-m);
    background: var(--pf-surface-raised);
    font-size: var(--pf-text-footnote);
}
.quest.done .q-title { color: var(--text-muted); }
.check {
    width: 18px;
    height: 18px;
    flex-shrink: 0;
    display: grid;
    place-items: center;
    border-radius: 50%;
    color: #fff;
    border: 1.5px solid var(--background-modifier-border-hover, var(--pf-hairline));
}
.done .check { background: var(--pf-growth); border-color: var(--pf-growth); }
.q-body { flex: 1; display: flex; flex-direction: column; gap: var(--pf-space-1); min-width: 0; }
.q-meta { color: var(--text-muted); font-variant-numeric: tabular-nums; }
.q-reward { font-size: var(--pf-text-caption); color: var(--text-muted); white-space: nowrap; font-variant-numeric: tabular-nums; }
.q-reward :global(svg) { width: 12px; height: 12px; vertical-align: -2px; }
.bar { height: 4px; border-radius: var(--pf-radius-pill); background: var(--background-modifier-border); overflow: hidden; }
.fill { height: 100%; border-radius: var(--pf-radius-pill); background: var(--pf-growth); transition: width 0.6s var(--pf-ease-out); }
.chest {
    display: flex;
    align-items: center;
    justify-content: center;
    gap: var(--pf-space-2);
    height: auto;
    min-height: 44px;
    padding: var(--pf-space-2);
    font-size: var(--pf-text-footnote);
    border-radius: var(--pf-radius-m);
    cursor: default;
}
.chest-icon :global(svg) { width: 22px; height: 22px; display: block; }
.chest:disabled { opacity: 1; color: var(--text-muted); background: transparent; border: 1px dashed var(--pf-hairline); box-shadow: none; }
/* Ready: the accent, once. No wiggle loop: the badge on the Journey tab already says it */
.chest.ready {
    cursor: pointer;
    font-weight: 600;
    color: var(--text-on-accent);
    background: var(--interactive-accent);
}
.chest.ready :global(svg) { width: 13px; height: 13px; vertical-align: -2px; }
.eyebrow { font-size: var(--pf-text-caption); font-weight: 600; color: var(--text-muted); padding: 0 2px; }
.next-desc { color: var(--text-muted); font-size: var(--pf-text-caption); line-height: 1.25; }
.all-ach summary { cursor: pointer; font-size: var(--pf-text-footnote); color: var(--text-muted); padding: var(--pf-space-1) 2px; }
:global(.is-mobile) .all-ach summary { min-height: 44px; display: flex; align-items: center; }
.ach-grid { list-style: none; margin: var(--pf-space-2) 0 0; padding: 0; display: grid; grid-template-columns: repeat(auto-fill, minmax(150px, 1fr)); gap: var(--pf-space-2); }
.ach { display: flex; gap: var(--pf-space-2); padding: 2px; }
/* Earned is the normal state; what is still to come is the one that steps back */
.ach:not(.got) strong { color: var(--text-muted); }
.ach-icon { flex: none; display: grid; place-items: center; height: 1.4em; color: var(--pf-text-tertiary); }
.ach.got .ach-icon { color: var(--pf-growth-text); }
.ach-body { display: flex; flex-direction: column; min-width: 0; font-size: var(--pf-text-caption); }
.ach-body strong { font-size: var(--pf-text-footnote); font-weight: 600; }
.ach-body span { color: var(--text-muted); line-height: 1.25; }
.stat-grid { display: grid; grid-template-columns: repeat(2, 1fr); gap: var(--pf-space-1); }
.stat { display: flex; flex-direction: column; padding: var(--pf-space-2) var(--pf-space-3); border-radius: var(--pf-radius-m); background: var(--pf-surface-raised); }
.stat b { font-size: 1rem; font-weight: 600; font-variant-numeric: tabular-nums; letter-spacing: -0.01em; }
.stat span { font-size: var(--pf-text-caption); color: var(--text-muted); }
.tags { display: flex; flex-wrap: wrap; gap: var(--pf-space-1); }
.tag-chip { font-size: var(--pf-text-footnote); padding: 2px 8px; border-radius: var(--pf-radius-s); background: var(--pf-surface-raised); }
.tag-chip.off { color: var(--pf-text-tertiary); }
.export { display: flex; flex-direction: column; gap: var(--pf-space-2); }
.export button { font-size: var(--pf-text-footnote); }
:global(.is-mobile) .export button { min-height: 44px; }

@container (max-width: 420px) {
    .quest:not(.next) {
        display: grid;
        grid-template-columns: 18px minmax(0, 1fr) auto;
        align-items: center;
    }
    .quest:not(.next) .q-reward {
        grid-column: 2 / -1;
        justify-self: start;
        white-space: normal;
    }
    .ach-grid { grid-template-columns: minmax(0, 1fr); }
    .stat-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); }
    .stat { min-width: 0; }
    .stat b { overflow-wrap: anywhere; }
}
</style>
