<script lang="ts">
import { tick } from 'svelte'
import { gamificationStore, questBoard, levelInfo, vitality, todayLog, settings, clockMinute } from '../stores'
import { FLORA_SPECIES, HOMESTEAD_BUILDINGS, isRipePlot } from '../assets/floraCatalog'
import HudBar from './HudBar.svelte'
import RewardToasts from './RewardToasts.svelte'
import VillageTab from './VillageTab.svelte'
import GroveTab from './GroveTab.svelte'
import MarketTab from './MarketTab.svelte'
import JourneyTab from './JourneyTab.svelte'
import IslesTab from './IslesTab.svelte'
import { frontier } from '../services/Islands'

/** Full-page workspace tab (true) or the compact sidebar panel under the timer (false). */
export let full = false

type Tab = 'village' | 'grove' | 'isles' | 'market' | 'journey'
export let activeTab: Tab = 'village'

let village: VillageTab

$: g = $gamificationStore
$: toPlace = Object.values(g.inventory).reduce((a, b) => a + (b > 0 ? b : 0), 0)
$: ripeCrops = g.homestead.filter(isRipePlot).length
$: finds = g.pickups?.length ?? 0
$: horizon = frontier(g)
$: questsLeft = $questBoard ? $questBoard.quests.filter((q) => !q.claimed).length : 0
$: chestReady = !!$questBoard && questsLeft === 0 && !$questBoard.chestClaimed
$: affordable =
    FLORA_SPECIES.some((s) => !g.unlockedSpecies.includes(s.id) && s.unlockLevel <= $levelInfo.level && g.sunlight >= s.sunlightCost && g.coins >= s.coinsCost) ||
    HOMESTEAD_BUILDINGS.some(
        (b) => !b.charterRank && !(b.unique && g.unlockedBuildings.includes(b.id)) && b.category !== 'path' && b.unlockLevel <= $levelInfo.level && g.sunlight >= b.sunlightCost && g.coins >= b.coinsCost,
    )

async function placeFromMarket(e: CustomEvent<string>) {
    activeTab = 'village'
    await tick()
    village?.startPlacing(e.detail)
}

const uid = Math.random().toString(36).slice(2, 7)
const TABS: { id: Tab; label: string }[] = [
    { id: 'village', label: 'Village' },
    { id: 'grove', label: 'Grove' },
    { id: 'isles', label: 'Isles' },
    { id: 'market', label: 'Market' },
    { id: 'journey', label: 'Journey' },
]

/** What a tab has waiting: a number to act on, or just a dot. `alert` marks something ready to collect. */
// Reactive, so the badges update when what they read changes
$: badge = (id: Tab): { count?: number; alert?: boolean; note: string } | null => {
    if (id === 'village') {
        if (ripeCrops) return { count: ripeCrops, alert: true, note: `${ripeCrops} crop${ripeCrops === 1 ? '' : 's'} ready to harvest` }
        if (finds) return { count: finds, alert: true, note: `${finds} find${finds === 1 ? '' : 's'} to pick up` }
        if (toPlace) return { count: toPlace, note: `${toPlace} to place` }
    }
    if (id === 'isles' && horizon && !horizon.focus) return { note: 'an island is waiting to be charted' }
    if (id === 'market' && affordable) return { note: 'something new is affordable' }
    if (id === 'journey') {
        if (chestReady) return { note: 'the daily chest is ready' }
        if (questsLeft) return { count: questsLeft, note: `${questsLeft} quest${questsLeft === 1 ? '' : 's'} left today` }
    }
    return null
}

/** Arrow keys, Home and End move between tabs (WAI-ARIA tabs pattern). */
function onTabKey(e: KeyboardEvent) {
    if (e.altKey || e.ctrlKey || e.metaKey) return
    const i = TABS.findIndex((t) => t.id === activeTab)
    const next = e.key === 'ArrowRight' ? i + 1 : e.key === 'ArrowLeft' ? i - 1 : e.key === 'Home' ? 0 : e.key === 'End' ? TABS.length - 1 : null
    if (next === null) return
    e.preventDefault()
    activeTab = TABS[(next + TABS.length) % TABS.length].id
    tick().then(() => document.getElementById(`pf-tab-${uid}-${activeTab}`)?.focus())
}

function greeting(now: Date): string {
    const h = now.getHours()
    return h < 5 ? 'Burning the midnight oil' : h < 12 ? 'Good morning' : h < 18 ? 'Good afternoon' : 'Good evening'
}
</script>

<div class="pf-forest" class:full>
    {#if full}
        <RewardToasts />
        <header class="page-head">
            <div>
                <h2>{greeting($clockMinute)}, {$levelInfo.title.toLowerCase()}</h2>
                <p>
                    {$todayLog.completedPomodoros}/{$settings.dailyGoal} trees today · {$vitality.blurb}
                </p>
            </div>
        </header>
        <HudBar />
    {/if}

    <!-- Text-only, like a segmented control: five pictures plus five words do not fit a side panel -->
    <!-- Focus lives on the tabs (roving tabindex); the list only listens for arrow keys they bubble up -->
    <!-- svelte-ignore a11y-interactive-supports-focus -->
    <div class="tabs" role="tablist" aria-label="Village" on:keydown={onTabKey}>
        {#each TABS as t (t.id)}
            {@const b = badge(t.id)}
            <button
                role="tab"
                id="pf-tab-{uid}-{t.id}"
                aria-selected={activeTab === t.id}
                aria-controls="pf-panel-{uid}"
                tabindex={activeTab === t.id ? 0 : -1}
                class:active={activeTab === t.id}
                on:click={() => (activeTab = t.id)}>
                {t.label}{#if b?.count}<span class="badge" class:alert={b.alert} aria-hidden="true">{b.count}</span>{:else if b}<span class="dot" aria-hidden="true"></span>{/if}{#if b}<span class="pf-sr-only">, {b.note}</span>{/if}
            </button>
        {/each}
    </div>

    <div class="content" role="tabpanel" id="pf-panel-{uid}" aria-labelledby="pf-tab-{uid}-{activeTab}">
        {#if activeTab === 'village'}
            <VillageTab bind:this={village} {full} on:market={() => (activeTab = 'market')} on:isles={() => (activeTab = 'isles')} />
        {:else if activeTab === 'grove'}
            <GroveTab {full} />
        {:else if activeTab === 'isles'}
            <IslesTab {full} on:visit={() => (activeTab = 'village')} />
        {:else if activeTab === 'market'}
            <MarketTab {full} on:place={placeFromMarket} />
        {:else}
            <JourneyTab {full} />
        {/if}
    </div>
</div>

<style>
.pf-forest {
    position: relative;
    display: flex;
    flex-direction: column;
    gap: var(--pf-space-3);
    width: 100%;
    padding: var(--pf-space-1) 2px var(--pf-space-4);
    font-size: 0.9rem;
    color: var(--text-normal);
}
.pf-forest.full {
    max-width: 1180px;
    margin: 0 auto;
    padding: 18px 22px 40px;
    gap: var(--pf-space-4);
}
.content {
    width: 100%;
    min-width: 0;
    container-type: inline-size;
}
.page-head h2 {
    margin: 0;
    font-size: 1.35rem;
    letter-spacing: -0.01em;
}
.page-head p {
    margin: 2px 0 0;
    color: var(--text-muted);
    font-size: var(--pf-text-sub);
    font-variant-numeric: tabular-nums;
}
.tabs {
    display: flex;
    gap: 2px;
    padding: 2px;
    overflow-x: auto;
    scrollbar-width: none;
    border-radius: var(--pf-radius-m);
    background: var(--background-secondary-alt, var(--background-secondary));
}
.tabs::-webkit-scrollbar { display: none; }
@media (max-width: 360px) {
    .tabs {
        display: grid;
        grid-template-columns: repeat(3, minmax(0, 1fr));
        gap: 0;
        overflow: visible;
    }
    .tabs button { min-width: 0; padding-inline: 4px; }
}
.tabs button {
    position: relative;
    /* Sized by their words, so "Journey 2" never crowds "Isles" */
    flex: 0 0 auto;
    min-height: 30px;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: var(--pf-space-1);
    padding: var(--pf-space-1) 6px;
    font-size: var(--pf-text-footnote);
    font-weight: 500;
    white-space: nowrap;
    border: none;
    box-shadow: none;
    background: transparent;
    color: var(--text-muted);
    border-radius: calc(var(--pf-radius-m) - 2px);
    cursor: pointer;
    transition: color var(--pf-dur-fast) var(--pf-ease-out), background-color var(--pf-dur-fast) var(--pf-ease-out);
}
/* A phone needs a taller target */
:global(.is-mobile) .tabs button { min-height: 44px; }
.tabs button:hover { color: var(--text-normal); }
.tabs button:focus-visible { outline: 2px solid var(--interactive-accent); outline-offset: -2px; }
.tabs button.active {
    color: var(--text-normal);
    font-weight: 600;
    background: var(--background-primary);
    box-shadow: 0 1px 2px rgba(0, 0, 0, 0.12), 0 0 0 0.5px var(--pf-hairline);
}
.badge {
    min-width: 16px;
    height: 16px;
    padding: 0 var(--pf-space-1);
    display: inline-grid;
    place-items: center;
    border-radius: var(--pf-radius-pill);
    font-size: var(--pf-text-caption);
    font-weight: 600;
    line-height: 1;
    font-variant-numeric: tabular-nums;
    color: var(--text-muted);
    background: var(--background-modifier-border);
}
/* Ready to collect: the accent, the one colour that says "act here" */
.badge.alert { color: var(--text-on-accent); background: var(--interactive-accent); }
.dot {
    flex: none;
    width: 6px;
    height: 6px;
    border-radius: 50%;
    background: var(--interactive-accent);
}
</style>
