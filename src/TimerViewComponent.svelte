<script lang="ts">
import TasksComponent from 'TasksComponent.svelte'
import TimerSettingsComponent from 'TimerSettingsComponent.svelte'
import type Timer from 'Timer'
import type Tasks from 'Tasks'
import type TaskTracker from 'TaskTracker'
import ForestComponent from './forest/ForestComponent.svelte'
import HudBar from './forest/HudBar.svelte'
import RewardToasts from './forest/RewardToasts.svelte'
import PlanStrip from './plan/PlanStrip.svelte'
import { gamificationStore, activePlantStore, pluginInstance, settings, todayLog, questBoard } from './stores'
import { islandName } from './services/Islands'
import { FLORA_SPECIES, getSpecies } from './assets/floraCatalog'
import { SPECIES_SVGS, growthSvg } from './assets/floraAssets'
import type { AmbientSoundType } from './services/SoundManager'
import { onMount, onDestroy } from 'svelte'
import { slide, fade } from 'svelte/transition'
import { cubicOut } from 'svelte/easing'
import { EARLY_HARVEST_RATE } from './services/Progression'
import Icon from './tasks/Icon.svelte'

export let timer: Timer
export let tasks: Tasks
export let tracker: TaskTracker
export let render: (content: string, el: HTMLElement) => void

type Extra = 'settings' | 'forest' | 'tasks' | 'close'
let extra: Extra = 'forest'
let forestTab: 'village' | 'grove' | 'market' | 'journey' = 'village'
let showSpeciesPicker = false
/** The control waiting for an answer to “Give up now?”; either one withers the tree. */
let confirmAbandon: 'reset' | 'mode' | null = null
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
// The session ended, or can end safely, while a question about it was open
$: if (!$timer.inSession || isBreak || $timer.extendOffered || $timer.taskDone) confirmAbandon = null
$: if (!isHyperfocus) showLandingPrompt = false
$: resetLabel = $timer.inSession && isHyperfocus ? 'Land hyperfocus (harvest tree)' : $timer.inSession && !isBreak ? 'Give up (reset)' : 'Reset'
$: mainLabel = $timer.running ? 'Pause' : $timer.inSession ? 'Resume' : 'Start'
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
$: towardText = toward ? `${toward.reachedOn ? 'on' : 'toward'} ${islandName(toward)}` : ''

// Two short lines (title + hint) instead of one long one: the caption sits
// near the bottom of the round dial, where there is little horizontal room.
$: [stageTitle, stageHint] =
    stage === 'break'
        ? ['Rest', 'stretch, sip, breathe']
        : isHyperfocus
          ? [species.name, [`${stage} · ${wallClock}`, towardText].filter(Boolean).join(' · ')]
          : stage === 'idle'
            ? [species.name, 'choose a seed']
            : [{ seed: 'Seed planted', sprout: 'Sprouting', sapling: 'Sapling', mature: 'Almost grown', withered: '' }[stage] ?? '', towardText]

$: stageLabel = stageHint ? `${stageTitle} · ${stageHint}` : stageTitle

// The focused task was checked off mid-session: offer to end it early
let dismissedAt: number | null = null
$: showTaskDone = $timer.taskDone && !$timer.extendOffered && dismissedAt !== $timer.taskDoneAt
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
    confirmAbandon = null
    timer.toggleTimer()
}

function leaveSession(by: 'reset' | 'mode') {
    const s = $timer
    if (s.hyperfocus && s.inSession) {
        onLanding()
        return
    }
    const wouldWither = s.inSession && s.mode === 'WORK' && s.elapsed >= 60000 && $settings.hardcoreMode && !s.taskDone && !s.extendOffered
    if (wouldWither && !confirmAbandon) {
        confirmAbandon = by
        return
    }
    confirmAbandon = null
    if (by === 'reset') timer.reset()
    else timer.toggleMode()
}

function togglePicker() {
    if (!$timer.inSession && !isBreak) showSpeciesPicker = !showSpeciesPicker
}

function pickSpecies(id: string) {
    engine?.selectSpecies(id)
    showSpeciesPicker = false
}

// Reduce Motion: banners fade in place instead of sliding open
const calm = typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches
const reveal = (node: Element) => (calm ? fade(node, { duration: 150 }) : slide(node, { duration: 200, easing: cubicOut }))

const AMBIENT: { value: AmbientSoundType; label: string; icon: 'volume-x' | 'cloud-rain' | 'waves' | 'wind' }[] = [
    { value: 'none', label: 'Silence', icon: 'volume-x' },
    { value: 'rain', label: 'Rain', icon: 'cloud-rain' },
    { value: 'forest_stream', label: 'Stream', icon: 'waves' },
    { value: 'breeze', label: 'Breeze', icon: 'wind' },
]
$: ambient = AMBIENT.find((a) => a.value === ($gamificationStore.ambientSound || 'none')) ?? AMBIENT[0]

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

        <div class="dial" class:running={$timer.running && !$settings.lowFps} class:break={isBreak} style="--ring:{ringColor}">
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
                <button class="mode-chip" on:click={() => leaveSession('mode')} title={isHyperfocus ? 'Hyperfocus active · select to land' : $timer.inSession && !isBreak ? 'End this session and take a break' : 'Switch between focus and break'}>
                    {#if $timer.running}<span class="breath"></span>{/if}
                    {#if isHyperfocus}<Icon name="waves" size={12} />{/if}
                    {isBreak ? 'Break' : isHyperfocus ? 'Hyperfocus' : 'Focus'}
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
                    title={$timer.inSession ? stageLabel : undefined}>
                    <div class="soil"></div>
                    {#key stage}
                        <div class="plant pf-scene stage-{stage}" class:idle={stage === 'idle'} style="transform: scale({plantScale})">
                            {@html plantSvg}
                        </div>
                    {/key}
                </div>

                <button class="time" on:click={onMainButton} title={mainLabel}>{timeDisplay}</button>
                <span class="stage-label" title={stageLabel}>
                    <span class="stage-title">{stageTitle}</span>
                    {#if stageHint}<span class="stage-hint">{stageHint}</span>{/if}
                </span>
            </div>

            {#if showSpeciesPicker && !$timer.inSession}
                <div class="picker">
                    <div class="picker-head">
                        <span>What will you grow?</span>
                        <button class="x" aria-label="Close" on:click={() => (showSpeciesPicker = false)}><Icon name="x" size={14} /></button>
                    </div>
                    <div class="picker-grid">
                        {#each FLORA_SPECIES.filter((s) => $gamificationStore.unlockedSpecies.includes(s.id)) as sp (sp.id)}
                            <button class="pick {sp.id === $gamificationStore.selectedSpeciesId ? 'active' : ''}" on:click={() => pickSpecies(sp.id)}>
                                <span class="pick-art">{@html sp.iconSvg}</span>
                                <span class="pick-name">{sp.name}</span>
                            </button>
                        {/each}
                    </div>
                    <button class="more" on:click={() => { showSpeciesPicker = false; openForest('market') }}>More seeds in the market <Icon name="arrow-right" size={12} /></button>
                </div>
            {/if}
        </div>

        {#if confirmAbandon}
            <div class="note" style="--tone: var(--color-red)" transition:reveal role="alert">
                <div class="note-head"><Icon name="alert" size={14} /><span class="note-title">Give up now? This tree will wither.</span></div>
                <div class="note-actions">
                    <button class="primary" on:click={() => (confirmAbandon = null)}>Keep growing</button>
                    <button class="destructive" on:click={() => confirmAbandon && leaveSession(confirmAbandon)}>Give up</button>
                </div>
            </div>
        {/if}

        {#if $timer.extendOffered}
            <div class="note" style="--tone: var(--color-cyan, #00b4d8)" transition:reveal role="status">
                <div class="note-head"><Icon name="waves" size={14} /><span class="note-title">In the flow?</span></div>
                <p>Ride the wave into open-ended hyperfocus, or rest and take your break.</p>
                <div class="note-actions">
                    <button class="primary" on:click={() => timer.extendIntoHyperfocus()}>Keep going</button>
                    <button on:click={() => timer.finishHeldSession()}>Take a break</button>
                </div>
            </div>
        {/if}

        {#if $timer.checkInPending}
            <div class="note" style="--tone: var(--color-blue, #3b8df0)" transition:reveal role="alert">
                <div class="note-head">
                    <Icon name="droplet" size={14} />
                    <span class="note-title">Body check-in <span class="note-time" aria-live="off">{wallClock}</span></span>
                    <button class="x" on:click={() => timer.dismissCheckIn()} aria-label="Dismiss"><Icon name="x" size={14} /></button>
                </div>
                <p>Sip some water, unclench your shoulders, take a deep breath.</p>
                <div class="note-actions">
                    <button class="primary" on:click={() => timer.ackCheckIn()}>Done</button>
                    <button on:click={() => timer.snoozeCheckIn(10)} aria-label="Remind me in 10 minutes">In 10 min</button>
                </div>
            </div>
        {/if}

        {#if showLandingPrompt}
            <div class="note" style="--tone: var(--pf-growth, var(--color-green))" transition:reveal role="dialog" aria-labelledby="pf-land-title">
                <div class="note-head">
                    <Icon name="sprout" size={14} />
                    <span class="note-title" id="pf-land-title">Land hyperfocus</span>
                    <button class="x" on:click={skipLand} aria-label="Skip"><Icon name="x" size={14} /></button>
                </div>
                <p>Where are you leaving off? Leave a breadcrumb note for your future self.</p>
                <input
                    type="text"
                    class="breadcrumb-input"
                    bind:value={breadcrumbInput}
                    aria-label="Breadcrumb note"
                    placeholder="e.g. Next step: write test for foo…"
                    on:keydown={(e) => { if (e.key === 'Enter') confirmLand() }} />
                <div class="note-actions">
                    <button class="primary" on:click={confirmLand}>Land & harvest</button>
                    <button on:click={skipLand}>Skip note</button>
                </div>
            </div>
        {/if}

        <!-- Ticking numbers are kept out of the announcements, or a screen reader repeats them all -->
        {#if showTaskDone}
            <div class="note" style="--tone: var(--pf-growth, var(--color-green))" transition:reveal role="status">
                <div class="note-head">
                    <Icon name="check-circle" size={14} />
                    <span class="note-title">Task done{#if !isHyperfocus}{' '}with <span class="note-time" aria-live="off">{spare}</span> to spare{/if}</span>
                    <button class="x" on:click={keepGoing} aria-label="Keep focusing"><Icon name="x" size={14} /></button>
                </div>
                {#if doneStep?.parentReady && doneStep.parent}
                    <p class="note-step">That was the last step of <strong>{doneStep.parent.description}</strong>.</p>
                {:else if doneStep?.next && doneStep.parent}
                    <p class="note-step">{doneStep.parent.subtasks?.done ?? 0}/{doneStep.parent.subtasks?.total ?? 0} steps of <strong>{doneStep.parent.description}</strong> done.</p>
                {/if}
                {#if isHyperfocus}
                    <p>Land your hyperfocus now, or keep going{doneStep?.next ? ' with the next step' : follow ? ` with ${follow.description}` : ''}.</p>
                    <div class="note-actions">
                        <button class="primary" on:click={onLanding}>Land hyperfocus</button>
                        {#if follow}
                            <button class="next" on:click={moveOn} title={followText}>{followText}</button>
                        {:else}
                            <button on:click={keepGoing}>Keep going</button>
                        {/if}
                    </div>
                {:else if harvestReady}
                    <p>Harvest a young tree now for your <span aria-live="off">{focusedMin}</span> focused minutes at {earlyPct} of the usual rewards, or keep going{doneStep?.next ? ' with the next step' : follow ? ` with ${follow.description}` : ''} for the full tree and its sapling.</p>
                    <div class="note-actions">
                        <button class="primary" on:click={() => timer.harvestEarly()}>Harvest early</button>
                        {#if follow}
                            <button class="next" on:click={moveOn} title={followText}>{followText}</button>
                        {:else}
                            <button on:click={keepGoing}>Keep going</button>
                        {/if}
                    </div>
                {:else}
                    <p>Early harvest opens in <span aria-live="off">{readyIn}</span>. {doneStep?.next ? 'Move on to the next step' : follow ? `Go back to ${follow.description}` : 'Pick your next task'} and keep this tree growing, or end the session now. It won't wither.</p>
                    <div class="note-actions">
                        {#if follow}
                            <button class="primary next" on:click={moveOn} title={followText}>{followText}</button>
                        {:else}
                            <button class="primary" on:click={pickNextTask}>Pick next task</button>
                        {/if}
                        <button on:click={() => timer.harvestEarly()}>End session</button>
                    </div>
                {/if}
            </div>
        {/if}

        <div class="btn-group">
            <button on:click={() => toggleExtra('tasks')} class="control {extra === 'tasks' ? 'active-icon' : ''}" aria-label="Tasks" aria-pressed={extra === 'tasks'}>
                <svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="5" width="6" height="6" rx="1" /><path d="m3 17 2 2 4-4" /><path d="M13 6h8" /><path d="M13 12h8" /><path d="M13 18h8" /></svg>
            </button>
            <button on:click={() => leaveSession('reset')} class="control" aria-label={resetLabel}>
                <svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8" /><path d="M3 3v5h5" /></svg>
            </button>
            <button on:click={onMainButton} class="control main-action-btn" aria-label={mainLabel}>
                {#if $timer.running}
                    <svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24" fill="currentColor"><rect width="4" height="16" x="6" y="4" rx="1" /><rect width="4" height="16" x="14" y="4" rx="1" /></svg>
                {:else}
                    <svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24" fill="currentColor"><path d="M7 4.5v15a1 1 0 0 0 1.5.86l12-7.5a1 1 0 0 0 0-1.72l-12-7.5A1 1 0 0 0 7 4.5z" /></svg>
                {/if}
            </button>
            <button on:click={() => toggleExtra('forest')} class="control {extra === 'forest' ? 'active-icon' : ''}" aria-label="Village & forest" aria-pressed={extra === 'forest'}>
                <svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M10 10v.2A3 3 0 0 1 8.9 16H5a3 3 0 0 1-1-5.8V10a3 3 0 0 1 6 0Z" /><path d="M7 16v6" /><path d="M13 19v3" /><path d="M12 19h8.3a1 1 0 0 0 .7-1.7L18 14h.3a1 1 0 0 0 .7-1.7L16 9h.2a1 1 0 0 0 .8-1.7L13 3l-1.4 1.5" /></svg>
            </button>
            <button on:click={() => toggleExtra('settings')} class="control {extra === 'settings' ? 'active-icon' : ''}" aria-label="Timer settings" aria-pressed={extra === 'settings'}>
                <svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z" /><circle cx="12" cy="12" r="3" /></svg>
            </button>
        </div>

        {#if $settings.timeBlocking}<PlanStrip {timer} {tracker} />{/if}

        <div class="today">
            <button class="goal" on:click={() => openForest('grove')} aria-label="{doneToday} of {goal} trees today">
                {#each Array(Math.max(goal, doneToday)) as _, i}
                    <span class="seedling {i < doneToday ? 'done' : ''} {i >= goal ? 'extra' : ''}"></span>
                {/each}
                <span class="goal-text">{doneToday}/{goal} <span class="unit">trees</span></span>
            </button>
            <button class="quests-chip" on:click={() => openForest('journey')} aria-label="{questsDone} of {$questBoard?.quests.length ?? 3} quests done today">
                <Icon name="flag" size={12} /><span class="goal-text">{questsDone}/{$questBoard?.quests.length ?? 3} <span class="unit">quests</span></span>
            </button>
            <label class="ambient">
                <Icon name={ambient.icon} size={13} />
                <select value={ambient.value} on:change={onAmbient} aria-label="Ambient sound while focusing">
                    {#each AMBIENT as a (a.value)}<option value={a.value}>{a.label}</option>{/each}
                </select>
            </label>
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
    position: relative;
    display: inline-flex;
    align-items: center;
    gap: 5px;
    height: auto;
    padding: 2px 10px;
    font-size: var(--pf-text-footnote);
    font-weight: 600;
    border-radius: var(--pf-radius-pill);
    border: none;
    box-shadow: none;
    background: color-mix(in srgb, var(--ring) 18%, transparent);
    color: var(--text-normal);
    cursor: pointer;
}
.mode-chip::after {
    /* A taller invisible hit area: the chip stays small, the tap target doesn't */
    content: '';
    position: absolute;
    inset: -12px 0;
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
    font-size: 1.6rem;
    font-weight: 700;
    font-variant-numeric: tabular-nums;
    letter-spacing: 0.01em;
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
    font-size: var(--pf-text-caption);
}
.stage-title {
    font-weight: 600;
    color: var(--text-muted);
}
.stage-hint {
    color: var(--pf-text-tertiary);
    font-variant-numeric: tabular-nums;
}

/* Seed picker */
.picker {
    position: absolute;
    top: 6px;
    left: -24px;
    right: -24px;
    z-index: 20;
    padding: var(--pf-space-3);
    border-radius: var(--pf-radius-l);
    background: var(--background-primary);
    border: 1px solid var(--pf-hairline);
    box-shadow: 0 14px 36px rgba(0, 0, 0, 0.3);
}
.picker-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    font-size: var(--pf-text-sub);
    font-weight: 600;
    margin-bottom: var(--pf-space-2);
}
.x {
    flex: none;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 28px;
    height: 28px;
    margin: -4px -4px -4px auto;
    padding: 0;
    background: none;
    border: none;
    box-shadow: none;
    border-radius: var(--pf-radius-s);
    cursor: pointer;
    color: var(--pf-text-tertiary);
}
.x:hover { color: var(--text-normal); background: var(--background-modifier-hover); }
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
    gap: 2px;
    height: auto;
    padding: 6px 2px;
    border-radius: var(--pf-radius-m);
    background: var(--pf-surface-raised);
    border: 1px solid var(--pf-hairline);
    box-shadow: none;
    cursor: pointer;
}
.pick:hover { border-color: var(--background-modifier-border-hover, var(--pf-hairline)); }
.pick.active { border-color: var(--interactive-accent); box-shadow: 0 0 0 1px var(--interactive-accent); }
.pick-art { width: 36px; height: 36px; }
.pick-art :global(svg) { width: 100%; height: 100%; }
.pick-name { font-size: var(--pf-text-caption); color: var(--text-muted); text-align: center; line-height: 1.15; }
.more {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 6px;
    width: 100%;
    margin-top: var(--pf-space-2);
    font-size: var(--pf-text-footnote);
}

/* Banners: one calm card shape; the tone only tints the icon, edge and wash */
.note {
    width: 100%;
    max-width: 280px;
    padding: 10px 12px;
    border-radius: var(--pf-radius-l);
    font-size: var(--pf-text-footnote);
    background: color-mix(in srgb, var(--tone) 7%, var(--pf-surface-raised));
    border: 1px solid color-mix(in srgb, var(--tone) 35%, var(--pf-hairline));
}
.note-head {
    display: flex;
    align-items: center;
    gap: var(--pf-space-2);
}
.note-head > :global(.pf-icon) { color: var(--tone); }
.note-title {
    flex: 1;
    min-width: 0;
    font-size: var(--pf-text-sub);
    font-weight: 600;
    color: var(--text-normal);
}
.note-time { font-variant-numeric: tabular-nums; color: var(--text-muted); font-weight: 500; }
.note p {
    margin: 6px 0 10px;
    color: var(--text-muted);
    line-height: 1.4;
}
.note p.note-step { margin-bottom: 0; color: var(--text-normal); }
.note-actions {
    display: flex;
    flex-wrap: wrap;
    gap: var(--pf-space-2);
    justify-content: flex-end;
    margin-top: var(--pf-space-2);
}
.note p + .note-actions { margin-top: 0; }
.note-actions button {
    height: auto;
    min-height: 28px;
    padding: 4px 12px;
    font-size: var(--pf-text-footnote);
    border-radius: var(--pf-radius-s);
    white-space: nowrap;
}
.note-actions .primary {
    background: var(--interactive-accent);
    color: var(--text-on-accent, #fff);
    font-weight: 600;
}
.note-actions .primary:hover { background: var(--interactive-accent-hover, var(--interactive-accent)); }
.note-actions .destructive { color: var(--text-error, var(--color-red)); }
.note-actions .next { min-width: 0; max-width: 60%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.breadcrumb-input {
    width: 100%;
    margin: 0 0 10px;
    padding: 4px 8px;
    font-size: var(--pf-text-footnote);
    border-radius: var(--pf-radius-s);
    border: 1px solid var(--pf-hairline);
    background: var(--background-primary);
    color: var(--text-normal);
    box-sizing: border-box;
}
.breadcrumb-input:focus {
    outline: none;
    border-color: var(--interactive-accent);
}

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
    transition: color var(--pf-dur-fast), background-color var(--pf-dur-fast), transform var(--pf-dur-fast) var(--pf-ease-out);
    display: flex;
    align-items: center;
    justify-content: center;
    width: 34px;
    height: 34px;
    border-radius: 50%;
}
.control:hover { color: var(--text-normal); background: var(--background-modifier-hover); }
/* The open panel reads by shape as well as colour */
.control.active-icon {
    color: var(--text-accent, var(--interactive-accent));
    background: color-mix(in srgb, var(--interactive-accent) 15%, transparent);
}
.control:focus-visible,
.plant-bed:focus-visible,
.time:focus-visible,
.mode-chip:focus-visible {
    outline: 2px solid var(--interactive-accent);
    outline-offset: 2px;
}
/* Touch screens: 44 pt targets */
:global(body.is-mobile) .btn-group { width: 264px; }
:global(body.is-mobile) .control { width: 44px; height: 44px; }
:global(body.is-mobile) .main-action-btn { width: 56px; height: 56px; }
:global(body.is-mobile) .x { width: 44px; height: 44px; margin: -12px -12px -12px auto; }
:global(body.is-mobile) .note-actions button { min-height: 44px; }
.main-action-btn {
    width: 48px;
    height: 48px;
    color: var(--text-on-accent, #fff);
    background: var(--interactive-accent);
    box-shadow: 0 4px 14px color-mix(in srgb, var(--interactive-accent) 40%, transparent);
}
.main-action-btn:hover { color: var(--text-on-accent, #fff); background: var(--interactive-accent-hover, var(--interactive-accent)); transform: scale(1.04); }
.main-action-btn:active { transform: scale(0.96); }

/* Today strip */
.today {
    display: flex;
    align-items: center;
    gap: 6px;
    width: 100%;
    max-width: 300px;
    justify-content: center;
    /* Narrow sidebars: the sound picker drops to its own line rather than squeezing the counts */
    flex-wrap: wrap;
}
.goal, .quests-chip, .ambient {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    white-space: nowrap;
    height: 28px;
    padding: 0 10px;
    border-radius: var(--pf-radius-pill);
    font-size: var(--pf-text-footnote);
    color: var(--text-muted);
    background: var(--pf-surface-raised);
    border: 1px solid var(--pf-hairline);
    box-shadow: none;
    cursor: pointer;
}
.goal:hover, .quests-chip:hover, .ambient:hover { color: var(--text-normal); border-color: var(--background-modifier-border-hover, var(--pf-hairline)); }
.goal:focus-visible, .quests-chip:focus-visible, .ambient:focus-within { outline: 2px solid var(--interactive-accent); outline-offset: 1px; }
:global(body.is-mobile) .goal, :global(body.is-mobile) .quests-chip, :global(body.is-mobile) .ambient { height: 44px; }
.seedling {
    width: 8px;
    height: 8px;
    border-radius: 50%;
    border: 1.5px solid color-mix(in srgb, var(--pf-growth) 70%, transparent);
}
.seedling.done { background: var(--pf-growth); border-color: var(--pf-growth); }
.seedling.extra { border-color: var(--pomodoro-forest-coin, #e0a800); background: var(--pomodoro-forest-coin, #e0a800); }
.goal-text { margin-left: 2px; font-weight: 600; color: var(--text-normal); font-variant-numeric: tabular-nums; }
.unit { font-weight: 500; color: var(--text-muted); }
.ambient { position: relative; padding: 0 0 0 10px; }
.ambient select {
    height: 100%;
    padding: 0 22px 0 2px;
    border: none;
    box-shadow: none;
    background-color: transparent;
    font-size: inherit;
    color: inherit;
    cursor: pointer;
    outline: none;
}
.pomodoro-extra {
    width: 100%;
    margin-top: var(--pf-space-4);
}
.breath {
    width: 6px;
    height: 6px;
    display: inline-block;
    background-color: var(--pomodoro-timer-dot-color);
    border-radius: 50%;
    animation: blink 1.6s ease-in-out infinite;
}
@keyframes blink {
    0%, 100% { opacity: 1; }
    50% { opacity: 0.25; }
}
/* Reduce Motion: no popping, scaling or pulsing; the plant simply appears at its size */
@media (prefers-reduced-motion: reduce) {
    .plant, .running .plant :global(svg), .running .head, .breath { animation: none; }
    .plant { transition: none; }
    .main-action-btn:hover, .main-action-btn:active { transform: none; }
}
</style>
