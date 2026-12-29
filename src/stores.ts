import { writable, derived, readable, type Writable, type Readable } from 'svelte/store'
import type PomodoroTimerPlugin from './main'
import PomodoroSettings, { type Settings } from './Settings'
import type { DayBlock } from './plan/PlanService'
import type { GamificationData, ActiveSessionPlant, PlacedHomesteadItem } from './types/forest'
import { gamificationStore, freshGamificationData } from './services/StorageManager'
import { dateKey, levelProgress, levelTitle, villageCharm, vitalityState } from './services/Progression'
import { charterStatus } from './services/Charter'

// Global reference to the plugin instance (set in onload)
export let pluginInstance: PomodoroTimerPlugin | null = null

export { gamificationStore }
export const settings: Writable<Settings> = PomodoroSettings.settings
export const activePlantStore: Writable<ActiveSessionPlant | null> = writable<ActiveSessionPlant | null>(null)

/** Today's time blocks; empty while time blocking is off. Filled by the plan service. */
export const todayBlocks: Writable<DayBlock[]> = writable<DayBlock[]>([])

/** The next open block of each planned task or card today, by `<note path>#<block id>`. */
export const plannedToday: Readable<Map<string, DayBlock>> = derived(todayBlocks, ($blocks) => {
    const out = new Map<string, DayBlock>()
    for (const b of $blocks) {
        const key = b.task ? `${b.task.path}#${b.task.blockLink.trim().replace(/^\^/, '')}` : ''
        if (key && !b.done && !out.has(key)) out.set(key, b)
    }
    return out
})

/** The island the village tab is showing; null for the home village. Not saved: every visit starts at home. */
export const viewedIsland: Writable<string | null> = writable<string | null>(null)

// Derived helpers
export const sunlight: Readable<number> = derived(gamificationStore, ($g) => $g.sunlight)
export const coins: Readable<number> = derived(gamificationStore, ($g) => $g.coins)
export const streak: Readable<GamificationData['streak']> = derived(gamificationStore, ($g) => $g.streak)
export const homestead: Readable<PlacedHomesteadItem[]> = derived(gamificationStore, ($g) => $g.homestead)
export const lifetimeStats: Readable<GamificationData['lifetimeStats']> = derived(gamificationStore, ($g) => $g.lifetimeStats)

export const levelInfo = derived(gamificationStore, ($g) => {
    const p = levelProgress($g.xp)
    return { ...p, title: levelTitle(p.level) }
})

/** The Village Charter: rank, the chapter being worked on and its goals. */
export const charter = derived(gamificationStore, ($g) => charterStatus($g))

export const charm: Readable<number> = derived(gamificationStore, ($g) => villageCharm($g.homestead))
export const vitality = derived(gamificationStore, ($g) => ({ value: $g.vitality, ...vitalityState($g.vitality) }))

/** Ticks every minute so time-of-day visuals and "today" rollovers stay current. */
export const clockMinute: Readable<Date> = readable(new Date(), (set) => {
    // The first reader may come long after startup
    set(new Date())
    const id = window.setInterval(() => set(new Date()), 60_000)
    return () => window.clearInterval(id)
})

export const todayLog = derived([gamificationStore, clockMinute], ([$g, $now]) => {
    const key = dateKey($now)
    return $g.dailyLogs[key] || { date: key, trees: [], totalMinutes: 0, completedPomodoros: 0, tasksCompleted: 0, breaksCompleted: 0 }
})

export const questBoard = derived([gamificationStore, clockMinute], ([$g, $now]) =>
    $g.questBoard && $g.questBoard.date === dateKey($now) ? $g.questBoard : null,
)

export function setPlugin(plugin: PomodoroTimerPlugin): void {
    pluginInstance = plugin
}

export function resetStoresForDebug(): void {
    if (pluginInstance?.storageManager) {
        pluginInstance.storageManager.updateGamification(() => freshGamificationData())
        pluginInstance.forestEngine?.ensureToday()
        void pluginInstance.storageManager.forceSave()
    }
}
