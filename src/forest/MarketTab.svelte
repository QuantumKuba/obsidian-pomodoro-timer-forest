<script lang="ts">
import { createEventDispatcher } from 'svelte'
import { gamificationStore, pluginInstance, levelInfo, settings } from '../stores'
import { FLORA_SPECIES, HOMESTEAD_BUILDINGS, isOffered } from '../assets/floraCatalog'
import { perkText } from '../services/Progression'
import { CHARTER_RANKS } from '../services/Charter'
import { ICONS } from '../assets/floraAssets'
import type { FloraSpecies, HomesteadBuilding } from '../types/forest'
import Icon from '../tasks/Icon.svelte'

export let full = false

const dispatch = createEventDispatcher<{ place: string }>()
const engine = pluginInstance?.forestEngine

let section: 'seeds' | 'builds' = 'seeds'

$: g = $gamificationStore
$: level = $levelInfo.level

function shortfall(sun: number, coin: number): string {
    const parts = []
    if (g.sunlight < sun) parts.push(`${sun - g.sunlight} sunlight`)
    if (g.coins < coin) parts.push(`${coin - g.coins} coins`)
    return parts.length ? `${parts.join(' and ')} to go` : ''
}

function shortfallHtml(sun: number, coin: number): string {
    const parts = []
    if (g.sunlight < sun) parts.push(`${sun - g.sunlight}${ICONS.sunlight}`)
    if (g.coins < coin) parts.push(`${coin - g.coins}${ICONS.coin}`)
    return parts.length ? `${parts.join(' + ')} to go` : ''
}

function buySpecies(sp: FloraSpecies) {
    engine?.unlockSpecies(sp.id)
}

function buyBuilding(b: HomesteadBuilding) {
    if (engine?.buyBuilding(b.id)) dispatch('place', `building:${b.id}`)
}

function placedCount(id: string): number {
    return g.homestead.filter((i) => i.itemId === id).length + (g.inventory[`building:${id}`] || 0)
}
</script>

<div class="pf-market" class:full>
    <div class="seg" role="group" aria-label="Market section">
        <button class:active={section === 'seeds'} aria-pressed={section === 'seeds'} on:click={() => (section = 'seeds')}>Nursery</button>
        <button class:active={section === 'builds'} aria-pressed={section === 'builds'} on:click={() => (section = 'builds')}>Builders</button>
    </div>

    {#if section === 'seeds'}
        <p class="hint">Unlock a species to grow it in focus sessions. Every tree you finish becomes a sapling for your village.</p>
        <div class="grid">
            {#each FLORA_SPECIES as sp (sp.id)}
                {@const owned = g.unlockedSpecies.includes(sp.id)}
                {@const locked = !owned && level < sp.unlockLevel}
                {@const afford = g.sunlight >= sp.sunlightCost && g.coins >= sp.coinsCost}
                <div class="card" class:owned class:locked style="--accent:{sp.color}">
                    <div class="art">{@html sp.iconSvg}{#if locked}<span class="lock">Lv {sp.unlockLevel}</span>{/if}</div>
                    <div class="body">
                        <div class="title"><strong>{sp.name}</strong><span class="tag">{sp.category}</span></div>
                        <p class="desc">{sp.description}</p>
                        <div class="foot">
                            {#if owned}
                                {#if g.selectedSpeciesId === sp.id}
                                    <span class="active-seed"><Icon name="check" size={12} />Current seed</span>
                                {:else}
                                    <button class="ghost" on:click={() => engine?.selectSpecies(sp.id)}>Use as seed</button>
                                {/if}
                                <span class="muted">{g.inventory[`tree:${sp.id}`] || 0} sapling{(g.inventory[`tree:${sp.id}`] || 0) === 1 ? '' : 's'}</span>
                            {:else if locked}
                                <span class="muted">Reach level {sp.unlockLevel} to unlock</span>
                            {:else}
                                <span class="cost">{@html ICONS.sunlight}{sp.sunlightCost} {@html ICONS.coin}{sp.coinsCost}</span>
                                <button class="buy" disabled={!afford} title={shortfall(sp.sunlightCost, sp.coinsCost)} on:click={() => buySpecies(sp)}>
                                    {@html afford ? 'Unlock' : shortfallHtml(sp.sunlightCost, sp.coinsCost)}
                                </button>
                            {/if}
                        </div>
                    </div>
                </div>
            {/each}
        </div>
    {:else}
        <p class="hint">Buildings grant lasting perks that grow with upgrades. Paths, brooks and decorations can be bought as often as you like. Garden plots grow crops while you focus.</p>
        <div class="grid">
            {#each HOMESTEAD_BUILDINGS.filter((b) => !b.charterRank && (isOffered(b, $settings.timeBlocking) || g.unlockedBuildings.includes(b.id))) as b (b.id)}
                {@const owned = b.unique && g.unlockedBuildings.includes(b.id)}
                {@const locked = level < b.unlockLevel}
                {@const afford = g.sunlight >= b.sunlightCost && g.coins >= b.coinsCost}
                {@const atLimit = !!b.limit && placedCount(b.id) >= b.limit}
                <div class="card" class:owned class:locked>
                    <div class="art">{@html b.iconSvg}{#if locked}<span class="lock">Lv {b.unlockLevel}</span>{/if}</div>
                    <div class="body">
                        <div class="title"><strong>{b.name}</strong><span class="tag">{b.category}</span></div>
                        <p class="desc">{b.description}</p>
                        {#if b.perk}<p class="perk">{perkText(b, 1)}</p>{/if}
                        {#if b.maxLevel > 1}<p class="upg">Upgrades to <span class="stars" role="img" aria-label="{b.maxLevel} stars">{'★'.repeat(b.maxLevel)}</span></p>{/if}
                        <div class="foot">
                            {#if owned}
                                <span class="active-seed"><Icon name="check" size={12} />Built</span>
                            {:else if locked}
                                <span class="muted">Reach level {b.unlockLevel} to build</span>
                            {:else}
                                <span class="cost">{@html ICONS.sunlight}{b.sunlightCost} {@html ICONS.coin}{b.coinsCost}</span>
                                {#if !b.unique && placedCount(b.id)}<span class="muted">own {placedCount(b.id)}{b.limit ? `/${b.limit}` : ''}</span>{/if}
                                {#if !atLimit}
                                    <button class="buy" disabled={!afford} title={shortfall(b.sunlightCost, b.coinsCost)} on:click={() => buyBuilding(b)}>
                                        {@html afford ? 'Build' : shortfallHtml(b.sunlightCost, b.coinsCost)}
                                    </button>
                                {/if}
                            {/if}
                        </div>
                    </div>
                </div>
            {/each}
        </div>
        <p class="hint charter-hint"><b>Charter landmarks</b> are never sold. The village earns one each time it rises a rank in the Village Charter (see the Journey tab).</p>
        <div class="grid">
            {#each HOMESTEAD_BUILDINGS.filter((b) => b.charterRank) as b (b.id)}
                {@const earned = g.unlockedBuildings.includes(b.id)}
                {@const rankName = CHARTER_RANKS[b.charterRank ?? 0]?.name}
                <div class="card charter" class:owned={earned} class:locked={!earned}>
                    <div class="art">{@html b.iconSvg}{#if !earned}<span class="lock">{rankName}</span>{/if}</div>
                    <div class="body">
                        <div class="title"><strong>{b.name}</strong><span class="tag">{b.category}</span></div>
                        <p class="desc">{b.description}</p>
                        {#if b.perk}<p class="perk">{perkText(b, 1)}</p>{/if}
                        <div class="foot">
                            {#if earned}
                                <span class="active-seed"><Icon name="check" size={12} />Earned</span>
                            {:else}
                                <span class="muted">Earned when the village becomes a {rankName}</span>
                            {/if}
                        </div>
                    </div>
                </div>
            {/each}
        </div>
    {/if}
</div>

<style>
.pf-market { display: flex; flex-direction: column; gap: var(--pf-space-3); }
.seg {
    display: flex;
    gap: 2px;
    padding: 2px;
    border-radius: var(--pf-radius-m);
    background: var(--pf-surface-raised);
}
.seg button {
    flex: 1;
    min-height: 28px;
    font-size: var(--pf-text-footnote);
    color: var(--text-muted);
    background: transparent;
    box-shadow: none;
    border: none;
    border-radius: calc(var(--pf-radius-m) - 2px);
    cursor: pointer;
}
.seg button:hover { color: var(--text-normal); }
:global(.is-mobile) .seg button, :global(.is-mobile) .buy, :global(.is-mobile) .ghost { min-height: 44px; }
.seg button.active {
    color: var(--text-normal);
    background: var(--background-primary);
    box-shadow: 0 1px 2px rgba(0, 0, 0, 0.12), 0 0 0 0.5px var(--pf-hairline);
    font-weight: 600;
}
.hint { margin: 0; font-size: var(--pf-text-footnote); line-height: 1.4; color: var(--text-muted); }
.charter-hint { margin-top: var(--pf-space-2); }
.card.charter { border-style: dashed; }
.card.charter.owned { border-style: solid; }
.grid { display: grid; grid-template-columns: 1fr; gap: var(--pf-space-2); }
.full .grid { grid-template-columns: repeat(auto-fill, minmax(min(100%, 280px), 1fr)); }
/* Cards are not clickable as a whole (the button is), so they get no hover lift */
.card {
    display: flex;
    gap: var(--pf-space-3);
    padding: var(--pf-space-3);
    border-radius: var(--pf-radius-l);
    background: var(--pf-surface-raised);
    border: 1px solid var(--pf-hairline);
}
.card.locked .art :global(svg) { filter: grayscale(1) brightness(0.8); opacity: 0.55; }
.card.locked .title strong { color: var(--text-muted); }
.art { position: relative; width: 56px; height: 56px; flex-shrink: 0; }
.art :global(svg) { width: 100%; height: 100%; }
.lock {
    position: absolute;
    left: 50%;
    bottom: -2px;
    transform: translateX(-50%);
    font-size: var(--pf-text-caption);
    font-weight: 600;
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
    padding: 0 6px;
    border-radius: var(--pf-radius-pill);
    color: var(--text-muted);
    background: var(--background-primary);
    border: 1px solid var(--pf-hairline);
}
.body { flex: 1; display: flex; flex-direction: column; gap: 3px; min-width: 0; }
.title { display: flex; justify-content: space-between; align-items: baseline; gap: 6px; font-size: var(--pf-text-sub); }
.title strong { font-weight: 600; }
.tag {
    flex: none;
    font-size: var(--pf-text-caption);
    color: var(--pf-text-tertiary);
    text-transform: capitalize;
}
.desc { margin: 0; font-size: var(--pf-text-footnote); color: var(--text-muted); line-height: 1.35; }
.perk { margin: 0; font-size: var(--pf-text-footnote); font-weight: 500; line-height: 1.35; color: var(--text-normal); }
.upg { margin: 0; font-size: var(--pf-text-caption); color: var(--text-muted); }
.upg .stars { color: var(--pomodoro-forest-coin); letter-spacing: 1px; }
.foot { display: flex; flex-wrap: wrap; align-items: center; gap: var(--pf-space-2); margin-top: var(--pf-space-1); min-height: 28px; }
.cost { font-size: var(--pf-text-footnote); font-weight: 600; font-variant-numeric: tabular-nums; display: inline-flex; align-items: center; gap: 2px; }
.cost :global(svg), .buy :global(svg) { width: 13px; height: 13px; }
.muted { font-size: var(--pf-text-footnote); color: var(--text-muted); font-variant-numeric: tabular-nums; }
.active-seed {
    display: inline-flex;
    align-items: center;
    gap: var(--pf-space-1);
    font-size: var(--pf-text-footnote);
    font-weight: 600;
    color: var(--pf-growth-text);
}
.buy {
    margin-left: auto;
    max-width: 100%;
    font-size: var(--pf-text-footnote);
    font-variant-numeric: tabular-nums;
    padding: 3px 12px;
    white-space: normal;
}
.buy:disabled { color: var(--text-muted); cursor: default; }
.ghost { font-size: var(--pf-text-footnote); padding: 3px 10px; }

@container (max-width: 420px) {
    .card { gap: var(--pf-space-2); padding: var(--pf-space-2); }
    .art { width: 48px; height: 48px; }
    .title { flex-wrap: wrap; }
    .title strong { min-width: 0; overflow-wrap: anywhere; }
    .buy, .ghost { min-width: 44px; }
}
</style>
