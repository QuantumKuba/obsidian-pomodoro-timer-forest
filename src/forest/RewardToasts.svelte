<script lang="ts">
import { onDestroy } from 'svelte'
import { fly, fade } from 'svelte/transition'
import { cubicOut } from 'svelte/easing'
import { pluginInstance } from '../stores'
import { SPECIES_SVGS, GROWTH_STAGE_SVGS, ICONS, BUILDING_SVGS, VILLAGER_SVGS, TREASURE_SVGS, growthSvg } from '../assets/floraAssets'
import { getResident } from '../services/Neighbours'
import { islandIconSvg } from '../render/ArchipelagoMap'
import type { RewardEvent } from '../types/forest'
import { writable } from 'svelte/store'
import Icon from '../tasks/Icon.svelte'

const events = pluginInstance?.forestEngine?.rewardEvents ?? writable<RewardEvent[]>([])

/** Events another part of the view shows in its own way (a board shows its cards' rewards on the card). */
export let hide: (e: RewardEvent) => boolean = () => false

/** Small things get a passing toast; everything else gets a card. */
const isToast = (e: RewardEvent) => e.kind === 'task' || e.kind === 'break' || e.kind === 'crop' || !!e.minor
const TOAST_ICONS = { task: 'check-circle', break: 'coffee', crop: 'sprout', treasure: 'sparkles', heart: 'tree', island: 'map' } as const
const toastIcon = (kind: string) => TOAST_ICONS[kind as keyof typeof TOAST_ICONS] ?? 'sparkles'

// Reduce Motion: Svelte's JS transitions don't see the CSS media query, so they fade instead of flying or scaling
const calm = typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches

$: small = $events.filter((e) => isToast(e) && !hide(e)).slice(-3)
$: card = $events.find((e) => !isToast(e))

// Toasts pass on their own; a card stays until it is dismissed, so nobody misses it
const timers = new Map<string, number>()
$: $events.forEach(schedule)

function schedule(e: RewardEvent) {
    if (!isToast(e) || timers.has(e.id)) return
    timers.set(e.id, window.setTimeout(() => dismiss(e.id), 3800))
}

function dismiss(id: string) {
    const t = timers.get(id)
    if (t) window.clearTimeout(t)
    timers.delete(id)
    pluginInstance?.forestEngine?.dismissReward(id)
}

onDestroy(() => timers.forEach((t) => window.clearTimeout(t)))

// One id per instance: the sidebar, the village and a board can each show this component
const titleId = `pf-card-title-${Math.random().toString(36).slice(2, 8)}`

/** Counts a total up from 0, so the reward lands rather than just appears. */
function countUp(node: HTMLElement, to: number) {
    if (calm || !to) return
    const start = performance.now()
    let frame = 0
    const tick = (now: number) => {
        const t = Math.min(1, (now - start) / 700)
        node.textContent = String(Math.round(to * cubicOut(t)))
        if (t < 1) frame = requestAnimationFrame(tick)
    }
    node.textContent = '0'
    frame = requestAnimationFrame(tick)
    return { destroy: () => cancelAnimationFrame(frame) }
}

// Toasts, cards and ledger lines have their own icons and art; a leading emoji only repeats them
const plainLabel = (label: string) => label.replace(/^(?:\p{Emoji_Presentation}|\p{Extended_Pictographic}\uFE0F?)\s+/u, '')

/** The title of a card that could not take focus, so it is announced instead. */
let unfocusedCard = ''
/** What had focus before the card took it. */
let returnTo: HTMLElement | null = null

/**
 * Focuses the card's button unless the person is busy elsewhere (typing in a note, say):
 * a card that finishes a quest must not swallow their next keystrokes.
 */
function takeFocus(button: HTMLElement, title: string) {
    const active = button.ownerDocument.activeElement as HTMLElement | null
    const typing = !!active?.matches('textarea, input:not([type="checkbox"]), [contenteditable="true"]')
    const idle = !active || active === button.ownerDocument.body || (!typing && !!button.closest('.workspace-leaf-content')?.contains(active))
    // A card that follows another keeps the place the first one took focus from
    if (!active?.closest('.pf-card-wrap')) returnTo = idle ? active : null
    if (idle) button.focus()
    unfocusedCard = idle ? '' : plainLabel(title)
}

/** Closes the card and hands focus back, unless another card is waiting to take it. */
function closeCard() {
    if (!card) return
    dismiss(card.id)
    if ($events.some((e) => !isToast(e))) return
    returnTo?.focus()
    returnTo = null
}

function art(e: RewardEvent): string {
    if (e.kind === 'wither') return GROWTH_STAGE_SVGS.withered
    if (e.kind === 'harvest' && e.speciesId) return SPECIES_SVGS[e.speciesId] || SPECIES_SVGS.classic_pine
    if (e.kind === 'early' && e.speciesId) return growthSvg('sapling', e.speciesId)
    if (e.kind === 'chest') return ICONS.chest
    if (e.kind === 'treasure') return (e.treasureId && TREASURE_SVGS[e.treasureId]) || ICONS.star
    if (e.kind === 'heart') return (e.speciesId && SPECIES_SVGS[e.speciesId]) || ICONS.sapling
    if (e.kind === 'rank') return (e.buildingId && BUILDING_SVGS[e.buildingId]) || ICONS.charter
    if (e.kind === 'island') return islandIconSvg(e.biome || 'meadow')
    if (e.kind === 'request') {
        const resident = e.residentId ? getResident(e.residentId) : undefined
        return resident ? VILLAGER_SVGS[resident.variant % VILLAGER_SVGS.length] : ICONS.star
    }
    if (e.kind === 'achievement' || e.kind === 'quest') return ICONS.star
    return ICONS.sapling
}

// Drawn icons instead of emoji: 🪙 renders as a grey coin on some platforms
function amounts(l: { sunlight?: number; coins?: number; xp?: number }): string {
    return [l.sunlight ? `+${l.sunlight}${ICONS.sunlight}` : '', l.coins ? `+${l.coins}${ICONS.coin}` : '', l.xp ? `+${l.xp} XP` : ''].filter(Boolean).join(' ')
}
/** The same amounts in words, for screen readers (the drawn icons have no text). */
function spoken(l: { sunlight?: number; coins?: number; xp?: number }): string {
    return [l.sunlight ? `${l.sunlight} sunlight` : '', l.coins ? `${l.coins} coins` : '', l.xp ? `${l.xp} XP` : ''].filter(Boolean).join(', ')
}
</script>

<!-- One polite live region for the toasts; a card is a dialog and takes focus, so it is read from there -->
<div class="pf-toasts" role="status" aria-live="polite">
    {#if card && unfocusedCard}<span class="pf-sr-only">{unfocusedCard}</span>{/if}
    {#each small as e (e.id)}
        <!-- svelte-ignore a11y-click-events-have-key-events a11y-no-static-element-interactions -->
        <div class="toast {e.kind}" in:fly={{ y: calm ? 0 : -8, duration: calm ? 150 : 220 }} out:fade={{ duration: 160 }} on:click={() => dismiss(e.id)}>
            <span class="t-icon"><Icon name={toastIcon(e.kind)} size={14} /></span>
            <span class="t-text">{plainLabel(e.title)}</span>
            <span class="t-amt" aria-hidden="true">{@html amounts(e)}</span>
            <span class="pf-sr-only">{spoken(e)}</span>
        </div>
    {/each}
</div>

{#if card}
    {#key card.id}
        <div class="pf-card-wrap" transition:fade={{ duration: 180 }}>
            <!-- svelte-ignore a11y-no-noninteractive-element-interactions -->
            <div
                class="pf-card {card.kind}"
                role="dialog"
                tabindex="-1"
                aria-labelledby={titleId}
                in:fly={{ y: calm ? 0 : 12, duration: calm ? 180 : 260, easing: cubicOut }}
                on:keydown={(e) => e.key === 'Escape' && (e.stopPropagation(), closeCard())}
            >
                {#if card.levelUp}
                    <div class="lvl-badge" aria-hidden="true">{card.levelUp}</div>
                {:else}
                <div class="art {card.kind === 'harvest' || card.kind === 'early' || card.kind === 'rank' || card.kind === 'heart' || card.kind === 'treasure' || card.kind === 'island' ? 'grow' : ''} {card.kind === 'request' ? 'person' : ''} {card.kind === 'treasure' ? 'find' : ''}">{@html art(card)}</div>
                {/if}
                {#if card.rank}<div class="rank-eyebrow">Village Charter</div><div class="rank-name">{card.rank}</div>{/if}
                {#if card.kind === 'treasure'}<div class="rank-eyebrow">Only from missions</div>{/if}
                {#if card.kind === 'heart'}<div class="rank-eyebrow heart-eyebrow">Heart Tree</div>{/if}
                {#if card.kind === 'island'}<div class="rank-eyebrow">The archipelago</div>{/if}
                <h3 id={titleId}>{plainLabel(card.title)}</h3>
                {#if card.subtitle}<p class="sub">{card.subtitle}</p>{/if}
                {#if card.sunlight || card.coins || card.xp}
                    <div class="totals">
                        {#if card.sunlight}<span class="tot">+<span use:countUp={card.sunlight}>{card.sunlight}</span> {@html ICONS.sunlight}<span class="pf-sr-only">sunlight</span></span>{/if}
                        {#if card.coins}<span class="tot">+<span use:countUp={card.coins}>{card.coins}</span> {@html ICONS.coin}<span class="pf-sr-only">coins</span></span>{/if}
                        {#if card.xp}<span class="tot">+<span use:countUp={card.xp}>{card.xp}</span> XP</span>{/if}
                    </div>
                {/if}
                {#if card.lines.length}
                    <ul class="lines">
                        {#each card.lines as l, i}
                            <li style="animation-delay:{150 + i * 90}ms"><span>{plainLabel(l.label)}</span><em>{@html amounts(l)}</em></li>
                        {/each}
                    </ul>
                {/if}
                <button class="ok" use:takeFocus={card.title} on:click={closeCard}>
                    {card.kind === 'wither' ? 'Plant another seed' : 'Continue'}
                </button>
            </div>
        </div>
    {/key}
{/if}

<style>
.pf-toasts {
    position: absolute;
    top: 6px;
    left: 8px;
    right: 8px;
    display: flex;
    flex-direction: column;
    gap: 5px;
    z-index: 40;
    pointer-events: none;
}
.toast {
    pointer-events: auto;
    cursor: pointer;
    display: flex;
    align-items: center;
    gap: var(--pf-space-2);
    padding: 7px 12px;
    border-radius: var(--pf-radius-m);
    font-size: var(--pf-text-footnote);
    background: var(--background-primary);
    border: 1px solid var(--pf-hairline);
    box-shadow: 0 6px 18px rgba(0, 0, 0, 0.18);
}
.t-icon { display: inline-flex; color: var(--pf-growth, var(--color-green)); }
.toast.break .t-icon, .toast.island .t-icon { color: var(--color-blue, var(--text-accent)); }
.toast.treasure .t-icon { color: var(--pomodoro-forest-coin, #e0a800); }
.t-text {
    flex: 1;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
    color: var(--text-muted);
    text-decoration: line-through;
    text-decoration-color: color-mix(in srgb, var(--pf-growth, var(--color-green)) 70%, transparent);
}
.toast.break .t-text, .toast.crop .t-text, .toast.treasure .t-text, .toast.heart .t-text { text-decoration: none; }
.t-amt :global(svg), .lines em :global(svg), .tot :global(svg) {
    width: 13px;
    height: 13px;
    vertical-align: -2px;
}
.t-amt {
    font-weight: 700;
    font-variant-numeric: tabular-nums;
    color: var(--pomodoro-forest-coin, #e0a800);
    white-space: nowrap;
}
.pf-card-wrap {
    position: absolute;
    inset: 0;
    z-index: 50;
    display: flex;
    align-items: flex-start;
    justify-content: center;
    padding: 18px 10px;
    background: rgba(8, 12, 10, 0.35);
    backdrop-filter: blur(2px);
}
.pf-card {
    position: relative;
    overflow: hidden;
    width: min(320px, 100%);
    text-align: center;
    padding: 18px 16px 14px;
    border-radius: 18px;
    background: var(--background-primary);
    border: 1px solid var(--background-modifier-border);
    box-shadow: 0 18px 50px rgba(0, 0, 0, 0.35);
}
.art.find { width: 64px; height: 64px; filter: drop-shadow(0 4px 10px rgba(255, 214, 120, 0.55)); }
.heart-eyebrow { color: color-mix(in srgb, #6f9a50 60%, var(--text-normal)); }
.art.person { width: 64px; height: 96px; }
.rank-eyebrow {
    position: relative;
    font-size: 0.72rem;
    font-weight: 700;
    color: color-mix(in srgb, #a8834a 60%, var(--text-normal));
}
.rank-name {
    position: relative;
    font-family: var(--font-interface-theme, inherit);
    font-size: 1.5rem;
    font-weight: 800;
    letter-spacing: 0.02em;
    background: linear-gradient(180deg, #e8c27a, #a8742e);
    -webkit-background-clip: text;
    background-clip: text;
    color: transparent;
}
.art {
    position: relative;
    width: 96px;
    height: 96px;
    margin: 0 auto 4px;
}
.art :global(svg) { width: 100%; height: 100%; }
.art.grow { animation: pf-grow 520ms var(--pf-ease-out) both; transform-origin: 50% 92%; }
/* The HUD's level badge, larger */
.lvl-badge {
    display: grid;
    place-items: center;
    width: 56px;
    height: 56px;
    margin: 4px auto 8px;
    border-radius: 50%;
    font-weight: 800;
    font-size: 1.5rem;
    font-variant-numeric: tabular-nums;
    color: #3b2a07;
    background: radial-gradient(circle at 35% 30%, #fff1b8, #ffc94a 55%, #e19b16);
    box-shadow: 0 0 0 4px rgba(255, 201, 74, 0.25);
}
h3 {
    position: relative;
    margin: 2px 0 2px;
    font-size: 1.02rem;
}
.sub {
    position: relative;
    margin: 0 0 8px;
    font-size: 0.78rem;
    color: var(--text-muted);
}
.totals {
    position: relative;
    display: flex;
    justify-content: center;
    gap: 8px;
    margin: 6px 0 8px;
}
.tot {
    font-weight: 800;
    font-size: 0.95rem;
    padding: 3px 9px;
    border-radius: 99px;
    font-variant-numeric: tabular-nums;
    color: var(--text-normal);
    background: var(--background-secondary);
}
.lines {
    position: relative;
    list-style: none;
    margin: 0 0 10px;
    padding: 0;
    text-align: left;
    font-size: 0.74rem;
}
.lines li {
    display: flex;
    justify-content: space-between;
    gap: 8px;
    padding: 3px 2px;
    border-bottom: 1px dashed var(--background-modifier-border);
    opacity: 0;
    animation: pf-line-in 0.3s ease-out forwards;
}
.lines em {
    font-style: normal;
    font-weight: 600;
    color: var(--text-muted);
    white-space: nowrap;
}
.ok {
    position: relative;
    width: 100%;
    padding: 7px;
    border-radius: 10px;
    font-weight: 700;
    background: var(--interactive-accent);
    color: var(--text-on-accent);
    cursor: pointer;
}
/* Reduce Motion: the art doesn't grow; the line items still fade in */
@media (prefers-reduced-motion: reduce) {
    .art.grow { animation: none; }
    .lines li { animation-name: pf-fade-in; }
}
@keyframes pf-fade-in { from { opacity: 0; } to { opacity: 1; } }
@keyframes pf-grow { from { transform: scale(0.8, 0.55); opacity: 0; } to { transform: none; opacity: 1; } }
@keyframes pf-line-in { from { opacity: 0; transform: translateY(4px); } to { opacity: 1; transform: none; } }
</style>
