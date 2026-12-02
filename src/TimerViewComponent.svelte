<script lang="ts">
import TasksComponent from 'TasksComponent.svelte'
import TimerSettingsComponent from 'TimerSettingsComponent.svelte'
import type Timer from 'Timer'
import type Tasks from 'Tasks'
import type TaskTracker from 'TaskTracker'
import ForestComponent from './forest/ForestComponent.svelte'
import HudBar from './forest/HudBar.svelte'
import RewardToasts from './forest/RewardToasts.svelte'
import { gamificationStore, activePlantStore, pluginInstance, settings, todayLog, questBoard } from './stores'
import { islandName } from './services/Islands'
import { FLORA_SPECIES, getSpecies } from './assets/floraCatalog'
import { SPECIES_SVGS, growthSvg } from './assets/floraAssets'
import type { AmbientSoundType } from './services/SoundManager'
import { onMount, onDestroy } from 'svelte'
import { slide } from 'svelte/transition'
import { EARLY_HARVEST_RATE } from './services/Progression'

export let timer: Timer
export let tasks: Tasks
export let tracker: TaskTracker
export let render: (content: string, el: HTMLElement) => void

type Extra = 'settings' | 'forest' | 'tasks' | 'close'
let extra: Extra = 'forest'
let forestTab: 'village' | 'grove' | 'market' | 'journey' = 'village'
let showSpeciesPicker = false
let confirmAbandon = false
let confettiCanvas: HTMLCanvasElement

const engine = pluginInstance?.forestEngine

onMount(() => {
    if (confettiCanvas && engine?.confettiEngine) engine.confettiEngine.attach(confettiCanvas)
})
onDestroy(() => {
    // The confetti engine is shared; only detach if it is still drawing on our canvas
    if (confettiCanvas) engine?.confettiEngine?.detach(confettiCanvas)
})

// Dial geometry
const R = 88
const C = 2 * Math.PI * R
$: isBreak = $timer.mode === 'BREAK'
$: isHyperfocus = $timer.hyperfocus
$: resetLabel = $timer.inSession && isHyperfocus ? 'Land hyperfocus (harvest tree)' : $timer.inSession && !isBreak ? 'Give up (reset)' : 'Reset'
$: progress = isHyperfocus ? (plant?.progressRatio ?? 0) : ($timer.count > 0 ? $timer.elapsed / $timer.count : 0)
$: dashOffset = C * (1 - progress)

$: plant = $activePlantStore
$: species = getSpecies(plant?.speciesId || $gamificationStore.selectedSpeciesId) || FLORA_SPECIES[0]
$: ringColor = isBreak ? '#4fc3f7' : isHyperfocus ? '#00b4d8' : species.color
$: stage = isBreak ? 'break' : plant ? plant.currentStage : 'idle'

// Grow smoothly within each of the four stages, then pop into the next
$: ratio = plant?.progressRatio ?? 0
$: withinStage = Math.min(1, (ratio % 0.25) / 0.25)
$: plantScale = stage === 'idle' || stage === 'break' ? 1 : stage === 'mature' ? 0.86 + 0.14 * Math.min(1, (ratio - 0.75) / 0.25) : 0.78 + 0.22 * withinStage
$: plantSvg =
    stage === 'break'
        ? TEA_SVG
        : stage === 'idle' || stage === 'mature'
          ? SPECIES_SVGS[species.id] || SPECIES_SVGS.classic_pine
          : growthSvg(stage as 'seed' | 'sprout' | 'sapling', species.id)

let wallClock = ''
$: if ($timer) {
    const now = new Date()
    wallClock = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`
}

$: timeDisplay = isHyperfocus ? $timer.elapsedHuman : $timer.remained.human

// The island this session is building toward, when its task or note belongs to one
$: toward = plant && !isBreak ? pluginInstance?.forestEngine?.sessionIslands?.()[0] : undefined
$: towardText = toward ? `${toward.reachedOn ? '🏝️' : '🪵'} ${islandName(toward)}` : ''

// Two short lines (title + hint) instead of one long one: the caption sits
// near the bottom of the round dial, where there is little horizontal room.
$: [stageTitle, stageHint] =
    stage === 'break'
        ? ['Rest', 'stretch, sip, breathe']
        : isHyperfocus
          ? [species.name, [`${stage} · ${wallClock}`, towardText].filter(Boolean).join(' · ')]
          : stage === 'idle'
            ? [species.name, 'tap to change']
            : [{ seed: 'Seed planted', sprout: 'Sprouting', sapling: 'Sapling', mature: 'Almost grown', withered: '' }[stage] ?? '', towardText]

$: stageLabel = stageHint ? `${stageTitle} · ${stageHint}` : stageTitle

// The focused task was checked off mid-session: offer to end it early
let dismissedAt: number | null = null
$: showTaskDone = $timer.taskDone && dismissedAt !== $timer.taskDoneAt
$: harvestReady = $timer.elapsed >= $timer.earlyHarvestAt
$: focusedMin = Math.floor($timer.elapsed / 60000)
$: readyIn = clock($timer.earlyHarvestAt - $timer.elapsed)
$: spare = clock($timer.remained.millis)
const earlyPct = `${Math.round(EARLY_HARVEST_RATE * 100)}%`

let showLandingPrompt = false
let breadcrumbInput = ''

function onLanding() {
    if ($settings.hyperfocusBreadcrumb) {
        showLandingPrompt = true
        breadcrumbInput = ''
    } else {
        void timer.land()
    }
}

function confirmLand() {
    showLandingPrompt = false
    void timer.land(breadcrumbInput.trim() || undefined)
}

function skipLand() {
    showLandingPrompt = false
    void timer.land()
}

function clock(ms: number): string {
    const total = Math.max(0, Math.ceil(ms / 1000))
    return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`
}

function keepGoing() {
    dismissedAt = $timer.taskDoneAt
}

function pickNextTask() {
    keepGoing()
    extra = 'tasks'
}

// Working down a list of subtasks: the next one is a click away, and the session carries on with it
$: doneStep = showTaskDone && $tasks ? timer.nextStepAfterDone($tracker.task) : undefined
$: follow = doneStep?.next ?? (doneStep?.parentReady ? doneStep.parent : undefined)
$: followText = doneStep?.next ? `Next: ${doneStep.next.description}` : follow ? `Back to ${follow.description}` : ''

function moveOn() {
    if (follow) void tracker.active(follow)
}

$: goal = $settings.dailyGoal || 4
$: doneToday = $todayLog.completedPomodoros
$: questsDone = $questBoard ? $questBoard.quests.filter((q) => q.claimed).length : 0

const TEA_SVG = `<svg viewBox="0 0 64 64" fill="none" xmlns="http://www.w3.org/2000/svg">
    <ellipse cx="32" cy="56" rx="20" ry="4" fill="#000" opacity=".15"/>
    <path class="steam" d="M26 20c-3-4 3-6 0-10M33 18c-3-4 3-6 0-10M40 20c-3-4 3-6 0-10" stroke="#b0bec5" stroke-width="2" stroke-linecap="round" opacity=".8"/>
    <path d="M16 28h32v10c0 9-7 15-16 15S16 47 16 38V28z" fill="#e8f1f2" stroke="#2b2118" stroke-opacity=".35"/>
    <path d="M18 30h28v4H18z" fill="#8d6e63" opacity=".55"/>
    <path d="M48 32h3a5 5 0 010 10h-4" stroke="#e8f1f2" stroke-width="3.5" fill="none"/>
    <path d="M22 44c3 4 17 4 20 0" stroke="#81c784" stroke-width="2" stroke-linecap="round"/>
</svg>`

function toggleExtra(value: Exclude<Extra, 'close'>) {
    extra = extra === value ? 'close' : value
}

function openForest(tab: typeof forestTab) {
    forestTab = tab
    extra = 'forest'
}

function onMainButton() {
    confirmAbandon = false
    timer.toggleTimer()
}

function onReset() {
    const s = $timer
    if (s.hyperfocus && s.inSession) {
        onLanding()
        return
    }
    const wouldWither = s.inSession && s.mode === 'WORK' && s.elapsed >= 60000 && $settings.hardcoreMode && !s.taskDone
    if (wouldWither && !confirmAbandon) {
        confirmAbandon = true
        return
    }
    confirmAbandon = false
    timer.reset()
}

function togglePicker() {
    if (!$timer.inSession && !isBreak) showSpeciesPicker = !showSpeciesPicker
}

function pickSpecies(id: string) {
    engine?.selectSpecies(id)
    showSpeciesPicker = false
}

function onAmbient(e: Event) {
    engine?.setAmbientSound((e.currentTarget as HTMLSelectElement).value as AmbientSoundType, $gamificationStore.ambientVolume || 0.3)
}
</script>

<!-- svelte-ignore a11y-click-events-have-key-events -->
<!-- svelte-ignore a11y-no-static-element-interactions -->
<div class="container">
    <canvas bind:this={confettiCanvas} class="confetti-canvas"></canvas>
    <RewardToasts />

    <div class="main">
        <HudBar compact />

        <div class="dial" class:running={$timer.running} class:break={isBreak} style="--ring:{ringColor}">
            <svg class="ring" viewBox="0 0 200 200" aria-hidden="true">
                <defs>
                    <linearGradient id="pf-ring-grad" x1="0" y1="0" x2="1" y2="1">
                        <stop offset="0" stop-color={ringColor} stop-opacity=".55" />
                        <stop offset="1" stop-color={ringColor} />
                    </linearGradient>
                </defs>
                <circle class="track" cx="100" cy="100" r={R} />
                {#each Array(60) as _, i}
                    <line
                        class="tick {i % 5 === 0 ? 'major' : ''}"
                        x1="100" y1={100 - R - 7} x2="100" y2={100 - R - (i % 5 === 0 ? 11 : 9)}
                        transform="rotate({i * 6} 100 100)" />
                {/each}
                <circle
                    class="progress"
                    cx="100" cy="100" r={R}
                    stroke="url(#pf-ring-grad)"
                    stroke-dasharray={C}
                    stroke-dashoffset={dashOffset}
                    transform="rotate(-90 100 100)" />
                {#if progress > 0}
                    <circle class="head" cx={100 + R * Math.sin(progress * 2 * Math.PI)} cy={100 - R * Math.cos(progress * 2 * Math.PI)} r="5" fill={ringColor} />
                {/if}
            </svg>

            <div class="face">
                <button class="mode-chip" on:click={() => timer.toggleMode()} title={isHyperfocus ? 'Hyperfocus active · tap to land' : 'Switch between focus and break'}>
                    {#if $timer.running}<span class="breath"></span>{/if}
                    {isBreak ? 'Break' : isHyperfocus ? '🌊 Hyperfocus' : 'Focus'}
                </button>

                <!-- svelte-ignore a11y-no-noninteractive-tabindex -->
                <div
                    class="plant-bed"
                    class:pickable={!$timer.inSession && !isBreak}
                    role={!$timer.inSession && !isBreak ? 'button' : undefined}
                    tabindex={!$timer.inSession && !isBreak ? 0 : undefined}
                    aria-label={!$timer.inSession && !isBreak ? 'Choose what to grow' : undefined}
                    on:click={togglePicker}
                    on:keydown={(e) => (e.key === 'Enter' || e.key === ' ') && (e.preventDefault(), togglePicker())}
                    title={$timer.inSession ? stageLabel : 'Choose what to grow'}>
                    <div class="soil"></div>
                    {#key stage}
                        <div class="plant pf-scene stage-{stage}" class:idle={stage === 'idle'} style="transform: scale({plantScale})">
                            {@html plantSvg}
                        </div>
                    {/key}
                </div>

                <button class="time" on:click={onMainButton} title={$timer.running ? 'Pause' : 'Start'}>{timeDisplay}</button>
                <span class="stage-label" title={stageLabel}>
                    <span class="stage-title">{stageTitle}</span>
                    {#if stageHint}<span class="stage-hint">{stageHint}</span>{/if}
                </span>
            </div>

            {#if showSpeciesPicker && !$timer.inSession}
                <div class="picker">
                    <div class="picker-head">
                        <span>What will you grow?</span>
                        <button class="x" aria-label="Close" on:click={() => (showSpeciesPicker = false)}>✕</button>
                    </div>
                    <div class="picker-grid">
                        {#each FLORA_SPECIES.filter((s) => $gamificationStore.unlockedSpecies.includes(s.id)) as sp (sp.id)}
                            <button class="pick {sp.id === $gamificationStore.selectedSpeciesId ? 'active' : ''}" on:click={() => pickSpecies(sp.id)}>
                                <span class="pick-art">{@html sp.iconSvg}</span>
                                <span class="pick-name">{sp.name}</span>
                            </button>
                        {/each}
                    </div>
                    <button class="more" on:click={() => { showSpeciesPicker = false; openForest('market') }}>🌱 More seeds in the market →</button>
                </div>
            {/if}
        </div>

        {#if confirmAbandon}
            <div class="abandon">
                <span>Give up now? This tree will wither.</span>
                <div>
                    <button class="keep" on:click={() => (confirmAbandon = false)}>Keep growing</button>
                    <button class="give-up" on:click={onReset}>Give up</button>
                </div>
            </div>
        {/if}

        {#if $timer.extendOffered}
            <div class="extend-banner" transition:slide={{ duration: 200 }} role="status">
                <div class="ci-head">
                    <span class="ci-title">🌊 In the flow?</span>
                </div>
                <p>Ride the wave into open-ended hyperfocus, or rest and take your break.</p>
                <div class="ci-actions">
                    <button class="ci-main" on:click={() => timer.extendIntoHyperfocus()}>🌊 Keep going</button>
                    <button on:click={() => timer.finishHeldSession()}>Take break 🥤</button>
                </div>
            </div>
        {/if}

        {#if $timer.checkInPending}
            <div class="check-in-banner" transition:slide={{ duration: 200 }} role="alert">
                <div class="ci-head">
                    <span class="ci-title">🌱 Body check-in ({wallClock})</span>
                    <button class="x" on:click={() => timer.dismissCheckIn()} aria-label="Dismiss">✕</button>
                </div>
                <p>Sip some water, unclench your shoulders, take a deep breath.</p>
                <div class="ci-actions">
                    <button class="ci-main" on:click={() => timer.ackCheckIn()}>👍 Took a sip / stretched</button>
                    <button on:click={() => timer.snoozeCheckIn(10)}>Snooze 10m</button>
                </div>
            </div>
        {/if}

        {#if showLandingPrompt}
            <div class="landing-banner" transition:slide={{ duration: 200 }} role="dialog">
                <div class="ci-head">
                    <span class="ci-title">🌾 Land Hyperfocus</span>
                    <button class="x" on:click={skipLand} aria-label="Skip">✕</button>
                </div>
                <p>Where are you leaving off? Leave a breadcrumb note for your future self.</p>
                <input
                    type="text"
                    class="breadcrumb-input"
                    bind:value={breadcrumbInput}
                    placeholder="e.g. Next step: write test for foo..."
                    on:keydown={(e) => { if (e.key === 'Enter') confirmLand() }} />
                <div class="ci-actions">
                    <button class="ci-main" on:click={confirmLand}>Land & harvest</button>
                    <button on:click={skipLand}>Skip note</button>
                </div>
            </div>
        {/if}

        {#if showTaskDone}
            <div class="task-done" transition:slide={{ duration: 200 }} role="status">
                <div class="td-head">
                    <span class="td-title">✅ Task done with {spare} to spare</span>
                    <button class="x" on:click={keepGoing} aria-label="Keep focusing" title="Keep focusing">✕</button>
                </div>
                {#if doneStep?.parentReady && doneStep.parent}
                    <p class="td-step">🌳 That was the last step of <strong>{doneStep.parent.description}</strong>.</p>
                {:else if doneStep?.next && doneStep.parent}
                    <p class="td-step">{doneStep.parent.subtasks?.done ?? 0}/{doneStep.parent.subtasks?.total ?? 0} steps of <strong>{doneStep.parent.description}</strong> done.</p>
                {/if}
                {#if harvestReady}
                    <p>Harvest a young tree now for your {focusedMin} focused minutes at {earlyPct} of the usual rewards, or keep going{doneStep?.next ? ' with the next step' : follow ? ` with ${follow.description}` : ''} for the full tree and its sapling.</p>
                    <div class="td-actions">
                        <button class="td-main" on:click={() => timer.harvestEarly()}>🌿 Harvest early</button>
                        {#if follow}
                            <button class="td-next" on:click={moveOn} title={followText}>{followText}</button>
                        {:else}
                            <button on:click={keepGoing}>Keep going</button>
                        {/if}
                    </div>
                {:else}
                    <p>Early harvest opens in {readyIn}. {doneStep?.next ? 'Move on to the next step' : follow ? `Go back to ${follow.description}` : 'Pick your next task'} and keep this tree growing, or end the session now. It won't wither.</p>
                    <div class="td-actions">
                        {#if follow}
                            <button class="td-main td-next" on:click={moveOn} title={followText}>{followText}</button>
                        {:else}
                            <button class="td-main" on:click={pickNextTask}>Pick next task</button>
                        {/if}
                        <button on:click={() => timer.harvestEarly()}>End session</button>
                    </div>
                {/if}
            </div>
        {/if}

        <div class="btn-group">
            <button on:click={() => toggleExtra('tasks')} class="control {extra === 'tasks' ? 'active-icon' : ''}" title="Tasks" aria-label="Tasks" aria-pressed={extra === 'tasks'}>
                <svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="5" width="6" height="6" rx="1" /><path d="m3 17 2 2 4-4" /><path d="M13 6h8" /><path d="M13 12h8" /><path d="M13 18h8" /></svg>
            </button>
            <button on:click={onReset} class="control" title={resetLabel} aria-label={resetLabel}>
                <svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8" /><path d="M3 3v5h5" /></svg>
            </button>
            <button on:click={onMainButton} class="control main-action-btn" title={$timer.running ? 'Pause' : 'Start'} aria-label={$timer.running ? 'Pause' : 'Start'}>
                {#if $timer.running}
                    <svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24" fill="currentColor"><rect width="4" height="16" x="6" y="4" rx="1" /><rect width="4" height="16" x="14" y="4" rx="1" /></svg>
                {:else}
                    <svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24" fill="currentColor"><path d="M7 4.5v15a1 1 0 0 0 1.5.86l12-7.5a1 1 0 0 0 0-1.72l-12-7.5A1 1 0 0 0 7 4.5z" /></svg>
                {/if}
            </button>
            <button on:click={() => toggleExtra('forest')} class="control {extra === 'forest' ? 'active-icon' : ''}" title="Village & forest" aria-label="Village & forest" aria-pressed={extra === 'forest'}>
                <svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M10 10v.2A3 3 0 0 1 8.9 16H5a3 3 0 0 1-1-5.8V10a3 3 0 0 1 6 0Z" /><path d="M7 16v6" /><path d="M13 19v3" /><path d="M12 19h8.3a1 1 0 0 0 .7-1.7L18 14h.3a1 1 0 0 0 .7-1.7L16 9h.2a1 1 0 0 0 .8-1.7L13 3l-1.4 1.5" /></svg>
            </button>
            <button on:click={() => toggleExtra('settings')} class="control {extra === 'settings' ? 'active-icon' : ''}" title="Timer settings" aria-label="Timer settings" aria-pressed={extra === 'settings'}>
                <svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M20 7h-9" /><path d="M14 17H5" /><circle cx="17" cy="17" r="3" /><circle cx="7" cy="7" r="3" /></svg>
            </button>
        </div>

        <div class="today">
            <button class="goal" on:click={() => openForest('grove')} title="{doneToday} of {goal} trees today">
                {#each Array(Math.max(goal, doneToday)) as _, i}
                    <span class="seedling {i < doneToday ? 'done' : ''} {i >= goal ? 'extra' : ''}"></span>
                {/each}
                <span class="goal-text">{doneToday}/{goal}</span>
            </button>
            <button class="quests-chip" on:click={() => openForest('journey')} title="Today's quests">
                📯 {questsDone}/{$questBoard?.quests.length ?? 3}
            </button>
            <select class="ambient" value={$gamificationStore.ambientSound || 'none'} on:change={onAmbient} title="Ambient sound while focusing" aria-label="Ambient sound while focusing">
                <option value="none">🔇</option>
                <option value="rain">🌧️</option>
                <option value="forest_stream">🏞️</option>
                <option value="breeze">🍃</option>
            </select>
        </div>
    </div>

    <div class="pomodoro-extra">
        {#if extra == 'tasks'}
            <TasksComponent {tasks} {tracker} {render} />
        {:else if extra == 'settings'}
            <TimerSettingsComponent />
        {:else if extra == 'forest'}
            <ForestComponent bind:activeTab={forestTab} />
        {/if}
    </div>
</div>

<style>
.container {
    width: 100%;
    min-width: 220px;
    display: flex;
    flex-direction: column;
    height: 100%;
    position: relative;
}
.confetti-canvas {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    pointer-events: none;
    z-index: 45;
}
.main {
    width: 100%;
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 10px;
    z-index: 2;
}

/* Dial */
.dial {
    position: relative;
    width: 220px;
    height: 220px;
    margin-top: 4px;
}
.ring {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    overflow: visible;
}
.track {
    fill: none;
    stroke: var(--pomodoro-timer-color);
    stroke-width: 6;
    opacity: 0.45;
}
.tick {
    stroke: var(--text-faint);
    stroke-width: 1;
    opacity: 0.4;
}
.tick.major {
    stroke-width: 1.6;
    opacity: 0.7;
}
.progress {
    fill: none;
    stroke-width: 9;
    stroke-linecap: round;
    transition: stroke-dashoffset 0.35s linear;
}
.head {
    filter: drop-shadow(0 0 4px var(--ring));
}
.running .head {
    animation: pf-head 1.6s ease-in-out infinite;
}
@keyframes pf-head {
    50% { r: 6.5; }
}
.face {
    position: absolute;
    inset: 22px;
    border-radius: 50%;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    background: radial-gradient(circle at 50% 35%, color-mix(in srgb, var(--ring) 14%, transparent), transparent 70%);
}
.mode-chip {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    height: auto;
    padding: 2px 10px;
    font-size: 0.72rem;
    font-weight: 700;
    letter-spacing: 0.01em;
    border-radius: 99px;
    border: none;
    box-shadow: none;
    background: color-mix(in srgb, var(--ring) 18%, transparent);
    color: var(--text-normal);
    cursor: pointer;
}
.plant-bed {
    position: relative;
    width: 96px;
    height: 84px;
    display: flex;
    align-items: flex-end;
    justify-content: center;
}
.plant-bed.pickable { cursor: pointer; }
.plant-bed.pickable:hover .plant { filter: brightness(1.08) drop-shadow(0 0 6px color-mix(in srgb, var(--ring) 60%, transparent)); }
.soil {
    position: absolute;
    bottom: 2px;
    width: 64px;
    height: 12px;
    border-radius: 50%;
    background: radial-gradient(ellipse at 50% 40%, #8d6e63, #5d4037 70%);
    opacity: 0.55;
}
.plant {
    position: relative;
    width: 84px;
    height: 84px;
    transform-origin: 50% 88%;
    transition: transform 0.9s ease;
    animation: pf-plant-pop 0.6s cubic-bezier(0.3, 1.6, 0.5, 1);
}
.plant :global(svg) { width: 100%; height: 100%; }
.plant.idle { opacity: 0.9; }
.running .plant :global(svg) { animation: pf-breathe 3.2s ease-in-out infinite; transform-origin: 50% 88%; }
.plant :global(.steam) { animation: pf-steam 2.4s ease-in-out infinite; }
@keyframes pf-plant-pop { from { transform: scale(0.3); } }
@keyframes pf-breathe { 50% { transform: scale(1.035) rotate(0.6deg); } }
@keyframes pf-steam { 0%, 100% { opacity: 0.2; transform: translateY(2px); } 50% { opacity: 0.9; transform: translateY(-2px); } }
.time {
    height: auto;
    padding: 0 6px;
    border: none;
    box-shadow: none;
    background: none;
    font-size: 1.55rem;
    font-weight: 800;
    font-variant-numeric: tabular-nums;
    letter-spacing: 0.02em;
    color: var(--pomodoro-timer-text-color);
    cursor: pointer;
}
.stage-label {
    display: flex;
    flex-direction: column;
    align-items: center;
    max-width: 136px;
    line-height: 1.25;
    text-align: center;
}
.stage-title,
.stage-hint {
    max-width: 100%;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
}
.stage-title {
    font-size: 0.68rem;
    font-weight: 600;
    color: var(--text-muted);
}
.stage-hint {
    font-size: 0.625rem;
    color: var(--text-faint);
}

/* Seed picker */
.picker {
    position: absolute;
    top: 6px;
    left: -24px;
    right: -24px;
    z-index: 20;
    padding: 10px;
    border-radius: 14px;
    background: var(--background-primary);
    border: 1px solid var(--interactive-accent);
    box-shadow: 0 14px 36px rgba(0, 0, 0, 0.35);
}
.picker-head {
    display: flex;
    justify-content: space-between;
    font-size: 0.78rem;
    font-weight: 700;
    margin-bottom: 8px;
}
.x { height: auto; padding: 0 6px; background: none; border: none; box-shadow: none; cursor: pointer; color: var(--text-muted); }
.picker-grid {
    display: grid;
    grid-template-columns: repeat(3, 1fr);
    gap: 6px;
    max-height: 170px;
    overflow-y: auto;
}
.pick {
    display: flex;
    flex-direction: column;
    align-items: center;
    height: auto;
    padding: 5px 2px;
    border-radius: 10px;
    background: var(--background-secondary);
    border: 1px solid var(--background-modifier-border);
    cursor: pointer;
}
.pick.active { border-color: var(--interactive-accent); box-shadow: 0 0 0 1px var(--interactive-accent); }
.pick-art { width: 36px; height: 36px; }
.pick-art :global(svg) { width: 100%; height: 100%; }
.pick-name { font-size: 0.625rem; color: var(--text-muted); text-align: center; line-height: 1.1; }
.more { width: 100%; margin-top: 8px; font-size: 0.72rem; }

.abandon {
    display: flex;
    flex-direction: column;
    gap: 6px;
    align-items: center;
    padding: 8px 10px;
    border-radius: 12px;
    font-size: 0.76rem;
    background: rgba(161, 136, 127, 0.15);
    border: 1px solid rgba(161, 136, 127, 0.5);
}
.abandon div { display: flex; gap: 6px; }

.extend-banner,
.check-in-banner,
.landing-banner {
    width: 100%;
    max-width: 280px;
    padding: 8px 10px;
    border-radius: 12px;
    font-size: 0.74rem;
}
.extend-banner {
    background: color-mix(in srgb, #00b4d8 14%, transparent);
    border: 1px solid color-mix(in srgb, #00b4d8 50%, transparent);
}
.check-in-banner {
    background: color-mix(in srgb, #26a69a 14%, transparent);
    border: 1px solid color-mix(in srgb, #26a69a 50%, transparent);
}
.landing-banner {
    background: color-mix(in srgb, #81c784 14%, transparent);
    border: 1px solid color-mix(in srgb, #81c784 50%, transparent);
}
.ci-head {
    display: flex;
    justify-content: space-between;
    align-items: center;
}
.ci-title {
    font-weight: 700;
    font-variant-numeric: tabular-nums;
}
.extend-banner p,
.check-in-banner p,
.landing-banner p {
    margin: 4px 0 8px;
    color: var(--text-muted);
    line-height: 1.35;
}
.ci-actions {
    display: flex;
    gap: 6px;
    justify-content: center;
}
.ci-actions button {
    font-size: 0.72rem;
    padding: 3px 10px;
}
.extend-banner .ci-main {
    background: #00b4d8;
    color: #fff;
}
.extend-banner .ci-main:hover {
    background: #0096c7;
}
.check-in-banner .ci-main {
    background: #26a69a;
    color: #fff;
}
.check-in-banner .ci-main:hover {
    background: #00897b;
}
.landing-banner .ci-main {
    background: #43a047;
    color: #fff;
}
.landing-banner .ci-main:hover {
    background: #388e3c;
}
.breadcrumb-input {
    width: 100%;
    margin: 4px 0 8px;
    padding: 4px 8px;
    font-size: 0.72rem;
    border-radius: 6px;
    border: 1px solid var(--background-modifier-border);
    background: var(--background-primary);
    color: var(--text-normal);
    box-sizing: border-box;
}
.breadcrumb-input:focus {
    outline: none;
    border-color: var(--interactive-accent);
}

.task-done {
    width: 100%;
    max-width: 280px;
    padding: 8px 10px;
    border-radius: 12px;
    font-size: 0.74rem;
    background: color-mix(in srgb, #43a047 12%, transparent);
    border: 1px solid color-mix(in srgb, #43a047 45%, transparent);
}
.td-head { display: flex; justify-content: space-between; align-items: center; }
.td-title { font-weight: 700; font-variant-numeric: tabular-nums; }
.task-done p { margin: 4px 0 8px; color: var(--text-muted); line-height: 1.35; }
.td-actions { display: flex; gap: 6px; justify-content: center; }
.td-actions button { font-size: 0.72rem; padding: 3px 10px; }
.td-main { background: #43a047; color: #fff; }
.td-main:hover { background: #388e3c; }
.task-done p.td-step { margin-bottom: 0; color: var(--text-normal); }
.td-next { min-width: 0; max-width: 60%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.abandon button { font-size: 0.72rem; padding: 3px 10px; }
.keep { background: var(--interactive-accent); color: var(--text-on-accent); }

/* Controls */
.btn-group {
    display: flex;
    justify-content: space-between;
    align-items: center;
    width: 220px;
}
.control {
    cursor: pointer;
    padding: 0;
    border: none;
    background: none;
    box-shadow: none;
    color: var(--text-muted);
    transition: color 0.15s, transform 0.15s;
    display: flex;
    align-items: center;
    justify-content: center;
    width: 32px;
    height: 32px;
    border-radius: 50%;
}
.control:hover { color: var(--text-normal); background: var(--background-modifier-hover); }
.control.active-icon { color: var(--interactive-accent); }
.control:focus-visible,
.plant-bed:focus-visible {
    outline: 2px solid var(--interactive-accent);
    outline-offset: 2px;
}
/* Touch screens: 44 pt targets */
:global(body.is-mobile) .btn-group { width: 264px; }
:global(body.is-mobile) .control { width: 44px; height: 44px; }
:global(body.is-mobile) .main-action-btn { width: 52px; height: 52px; }
.main-action-btn {
    width: 48px;
    height: 48px;
    color: #fff !important;
    background: var(--ring, var(--interactive-accent));
    box-shadow: 0 4px 14px color-mix(in srgb, var(--ring, var(--interactive-accent)) 45%, transparent);
}
.main-action-btn:hover { transform: scale(1.07); background: var(--ring, var(--interactive-accent)); }

/* Today strip */
.today {
    display: flex;
    align-items: center;
    gap: 6px;
    width: 100%;
    max-width: 300px;
    justify-content: center;
}
.goal, .quests-chip {
    display: inline-flex;
    align-items: center;
    gap: 3px;
    height: 26px;
    padding: 0 9px;
    border-radius: 99px;
    font-size: 0.7rem;
    background: var(--background-secondary);
    border: 1px solid var(--background-modifier-border);
    box-shadow: none;
    cursor: pointer;
}
.seedling {
    width: 8px;
    height: 8px;
    border-radius: 50%;
    border: 1.5px solid #81c784;
}
.seedling.done { background: #43a047; border-color: #43a047; }
.seedling.extra { border-color: #ffb300; background: #ffb300; }
.goal-text { margin-left: 3px; font-weight: 700; font-variant-numeric: tabular-nums; }
.ambient {
    height: 26px;
    padding: 0 4px;
    font-size: 0.75rem;
    border-radius: 99px;
}
.pomodoro-extra {
    width: 100%;
    margin-top: 1rem;
}
.breath {
    width: 6px;
    height: 6px;
    display: inline-block;
    background-color: var(--pomodoro-timer-dot-color);
    border-radius: 50%;
    animation: blink 1.2s ease-in-out infinite;
}
@keyframes blink {
    0%, 100% { opacity: 1; }
    50% { opacity: 0.2; }
}
</style>
