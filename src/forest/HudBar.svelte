<script lang="ts">
import { sunlight, coins, streak, levelInfo, vitality, charter } from '../stores'
import { ICONS } from '../assets/floraAssets'
import { tweened } from 'svelte/motion'
import { cubicOut } from 'svelte/easing'

export let compact = false

// Counters roll up smoothly instead of jumping — small, satisfying feedback; Reduce Motion sets them at once
const calm = typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches
const duration = calm ? 0 : 900
const sun = tweened($sunlight, { duration, easing: cubicOut })
const coin = tweened($coins, { duration, easing: cubicOut })
const xpRatio = tweened($levelInfo.ratio, { duration, easing: cubicOut })
$: sun.set($sunlight)
$: coin.set($coins)
$: xpRatio.set($levelInfo.ratio)
$: chapterNote = $charter.chapter ? `${$charter.done} of ${$charter.total} goals toward ${$charter.nextRankName}` : 'the charter is complete'
</script>

<div class="pf-hud" class:compact>
    <div class="level" title="{$levelInfo.title} · {$levelInfo.into}/{$levelInfo.needed} XP to level {$levelInfo.level + 1}. The village is a {$charter.rankName}: {chapterNote}.">
        <span class="lvl-badge"><span class="pf-sr-only">Level</span>{$levelInfo.level}</span>
        <div class="lvl-meta">
            <span class="lvl-title">
                {#if !compact}{`${$levelInfo.title} · `}{/if}<span class="rank">{$charter.rankName}</span>{#if $charter.chapter}<span class="rank-prog">{` · ${$charter.done}/${$charter.total}`}</span>{/if}
            </span>
            <div class="xp-track"><div class="xp-fill" style="width:{Math.round($xpRatio * 100)}%"></div></div>
        </div>
    </div>
    <div class="res">
        <span class="chip sun" title="Sunlight — earned by focusing">{@html ICONS.sunlight}<b>{Math.round($sun).toLocaleString()}</b><span class="pf-sr-only">sunlight</span></span>
        <span class="chip coin" title="Coins — earned by finishing tasks, quests and focus">{@html ICONS.coin}<b>{Math.round($coin).toLocaleString()}</b><span class="pf-sr-only">coins</span></span>
        <span class="chip streak {$streak.current > 0 ? 'lit' : ''}" title="Focus streak · longest {$streak.longest} days">{@html ICONS.flame}<b>{$streak.current}</b><span class="pf-sr-only">day streak</span></span>
        {#if !compact}
            <span class="chip vit {$vitality.mood}" title="Village vitality: {$vitality.label}. {$vitality.blurb}">
                <span class="vit-dot"></span><b>{$vitality.value}%</b><span class="pf-sr-only">vitality, {$vitality.label}</span>
            </span>
        {/if}
    </div>
</div>

<style>
.pf-hud {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    width: 100%;
    padding: 6px 10px;
    border-radius: var(--pf-radius-l);
    background: var(--pf-surface-raised);
    border: 1px solid var(--pf-hairline);
}
.level {
    display: flex;
    align-items: center;
    gap: 7px;
    min-width: 0;
    flex: 1;
}
.lvl-badge {
    flex-shrink: 0;
    display: grid;
    place-items: center;
    width: 26px;
    height: 26px;
    border-radius: 50%;
    font-weight: 800;
    font-size: 0.8rem;
    color: #3b2a07;
    background: radial-gradient(circle at 35% 30%, #fff1b8, #ffc94a 55%, #e19b16);
    box-shadow: 0 0 0 2px rgba(255, 201, 74, 0.25);
}
.lvl-meta {
    display: flex;
    flex-direction: column;
    gap: 3px;
    min-width: 40px;
    flex: 1;
}
.lvl-title {
    font-size: var(--pf-text-caption);
    color: var(--text-muted);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
}
.rank { color: var(--text-normal); font-weight: 600; }
.rank-prog { font-variant-numeric: tabular-nums; }
.xp-track {
    height: 5px;
    border-radius: 99px;
    background: var(--background-modifier-border);
    overflow: hidden;
}
.xp-fill {
    height: 100%;
    border-radius: 99px;
    background: linear-gradient(90deg, #ffd54f, #ffb300);
}
.res {
    display: flex;
    gap: 8px;
    align-items: center;
    flex-shrink: 0;
}
.chip {
    display: inline-flex;
    align-items: center;
    gap: 3px;
    font-size: var(--pf-text-sub);
    font-variant-numeric: tabular-nums;
}
.chip :global(svg) {
    width: 15px;
    height: 15px;
}
/* The icons carry the colour; the numbers stay in body text */
.chip b { color: var(--text-normal); font-weight: 600; }
.chip.streak :global(svg) { filter: grayscale(1); opacity: 0.6; }
.chip.streak.lit :global(svg) { filter: none; opacity: 1; }
.chip.streak:not(.lit) b { color: var(--text-muted); }
.vit-dot {
    width: 8px;
    height: 8px;
    border-radius: 50%;
    background: #9e9e9e;
}
.vit.thriving .vit-dot { background: #66bb6a; box-shadow: 0 0 6px #66bb6a; }
.vit.healthy .vit-dot { background: #aed581; }
.vit.sleepy .vit-dot { background: #ffb74d; }
.vit.dormant .vit-dot { background: #90a4ae; }
.compact {
    padding: 5px 8px;
}
</style>
