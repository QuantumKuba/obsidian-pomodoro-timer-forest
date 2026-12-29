import type PomodoroTimerPlugin from '../main'
import PomodoroSettings, { cleanSettings, type Settings } from '../Settings'
import type { BiomeType, CharterState, HeartTreeState, Pickup, PluginData, GamificationData, VillagerRequest } from '../types/forest'
import { writable, type Writable, get } from 'svelte/store'
import { Notice } from 'obsidian'
import { BIOME_UNLOCK_LEVELS } from '../assets/floraCatalog'
import { levelFromXp } from './Progression'
import { CHARTER_CHAPTERS } from './Charter'
import { requestReward } from './Neighbours'
import { getTreasure, isOrnament } from '../assets/treasureCatalog'
import { cleanSatchel } from './Treasures'
import { getIsland, isReached, landSizeOf, normalizeIslands } from './Islands'

export const CURRENT_DATA_VERSION = 3

export const DEFAULT_GAMIFICATION_DATA: GamificationData = {
    sunlight: 150, // Starting bonus for new planters
    coins: 15,
    xp: 0,
    selectedSpeciesId: 'classic_pine',
    activeBiome: 'meadow',
    unlockedBiomes: ['meadow'],
    streak: {
        current: 0,
        longest: 0,
        lastCheckInDate: '',
        shieldMonth: '',
        shieldsUsed: 0,
    },
    unlockedSpecies: ['classic_pine'],
    unlockedBuildings: ['campfire'],
    // A couple of starter saplings so the village can be decorated right away
    inventory: { 'tree:classic_pine': 2 },
    homestead: [
        {
            id: 'init_campfire',
            itemType: 'building',
            itemId: 'campfire',
            gridX: 2,
            gridY: 2,
            level: 1,
            customName: 'Homestead Heart',
        },
    ],
    landSize: 5,
    vitality: 60,
    lastVisitDate: '',
    questBoard: null,
    achievements: [],
    rewardedTaskKeys: { date: '', keys: [] },
    dailyLogs: {},
    boards: {},
    charter: { rank: 0, met: [], reachedOn: {} },
    requests: [],
    friendship: {},
    lastRequestDate: '',
    satchel: {},
    ornaments: [],
    pickups: [],
    heartTree: null,
    chestPity: 0,
    islands: [],
    tagMappings: [
        { tag: '#code', speciesId: 'classic_pine' },
        { tag: '#dev', speciesId: 'classic_pine' },
        { tag: '#write', speciesId: 'sakura' },
        { tag: '#writing', speciesId: 'sakura' },
        { tag: '#study', speciesId: 'ancient_oak' },
        { tag: '#reading', speciesId: 'ancient_oak' },
        { tag: '#zen', speciesId: 'bonsai' },
        { tag: '#meditate', speciesId: 'bonsai' },
        { tag: '#creative', speciesId: 'autumn_maple' },
        { tag: '#sprint', speciesId: 'sunflower' },
    ],
    ambientSound: 'none',
    ambientVolume: 0.3,
    lifetimeStats: {
        totalFocusMinutes: 0,
        totalPomodoros: 0,
        treesGrown: 0,
        treesWithered: 0,
        earlyHarvests: 0,
        tasksCompleted: 0,
        breaksCompleted: 0,
        questsCompleted: 0,
        chestsOpened: 0,
        cropsHarvested: 0,
        cardsCompleted: 0,
        cardsOnEstimate: 0,
        boardsCleared: 0,
        hyperfocusSessions: 0,
        hyperfocusMinutes: 0,
        checkInsAcked: 0,
        requestsFulfilled: 0,
        islandsReached: 0,
        islandMinutes: 0,
        blocksKept: 0,
    },
    preferences: {
        hardcoreMode: true,
        enableCelebrationParticles: true,
        ambientForestSounds: true,
        logToDailyNoteWithDataview: false,
    },
}

export const DEFAULT_PLUGIN_DATA: PluginData = {
    version: CURRENT_DATA_VERSION,
    settings: PomodoroSettings.DEFAULT_SETTINGS,
    gamification: DEFAULT_GAMIFICATION_DATA,
}

export function freshGamificationData(): GamificationData {
    return structuredClone(DEFAULT_GAMIFICATION_DATA)
}

/** A charter from disk, or a fresh one; ranks and met goals are only ever kept, never lowered. */
function normalizeCharter(raw: unknown): CharterState {
    const c = (raw && typeof raw === 'object' ? raw : {}) as Partial<CharterState>
    return {
        rank: Math.max(0, Math.min(CHARTER_CHAPTERS.length, Math.floor(Number(c.rank) || 0))),
        met: Array.isArray(c.met) ? c.met.filter((id): id is string => typeof id === 'string') : [],
        reachedOn: c.reachedOn && typeof c.reachedOn === 'object' ? { ...c.reachedOn } : {},
        ...(Number(c.legacy) > 0 ? { legacy: Math.floor(Number(c.legacy)) } : {}),
    }
}

function isRequest(r: unknown): r is VillagerRequest {
    const q = r as Partial<VillagerRequest> | null
    return !!q && typeof q.id === 'string' && typeof q.residentId === 'string' && typeof q.kind === 'string' && typeof q.target === 'number'
}

function isPickup(p: unknown): p is Pickup {
    const q = p as Partial<Pickup> | null
    return !!q && typeof q.id === 'string' && typeof q.itemId === 'string' && !!getTreasure(q.itemId)
}

/** A Heart Tree from disk, or none. Its bond is only ever kept; a tree that is gone leaves the record waiting for another. */
function normalizeHeartTree(raw: unknown, found: string[]): HeartTreeState | null {
    if (!raw || typeof raw !== 'object') return null
    const h = raw as Partial<HeartTreeState>
    const hung = Array.isArray(h.hung) ? h.hung.filter((id): id is string => typeof id === 'string' && found.includes(id)) : []
    return {
        itemId: typeof h.itemId === 'string' ? h.itemId : null,
        speciesId: typeof h.speciesId === 'string' ? h.speciesId : 'classic_pine',
        bond: Math.max(0, Math.floor(Number(h.bond) || 0)),
        tendedOn: typeof h.tendedOn === 'string' ? h.tendedOn : '',
        blessing: !!h.blessing,
        hung: Array.from(new Set(hung)),
        chosenOn: typeof h.chosenOn === 'string' ? h.chosenOn : '',
    }
}

/** Old plugin versions stored their data in different shapes; nothing in it can be trusted. */
interface RawPluginData {
    version?: number
    settings?: Partial<Settings>
    gamification?: Partial<GamificationData>
    // pre-2.0 layouts
    workLen?: number
    pointsData?: { total?: number }
    forest?: { name?: string; level?: number }[]
}

// Single canonical gamification store
export const gamificationStore: Writable<GamificationData> = writable<GamificationData>(freshGamificationData())

/** What data.json held when it was read. */
type DiskState =
    | { kind: 'missing' }
    | { kind: 'ok'; raw: unknown; key: string }
    /** Not valid JSON: half written, or a sync tool left git conflict markers in it. */
    | { kind: 'unreadable'; conflict: boolean }

/** JSON text that does not depend on key order, to tell whether the file really changed. */
function canonicalJson(value: unknown): string {
    const sortKeys = (v: unknown): unknown => {
        if (Array.isArray(v)) return v.map(sortKeys)
        if (v && typeof v === 'object') {
            const src = v as Record<string, unknown>
            const out: Record<string, unknown> = {}
            for (const key of Object.keys(src).sort()) out[key] = sortKeys(src[key])
            return out
        }
        return v
    }
    return JSON.stringify(sortKeys(value))
}

/**
 * Owns data.json. Syncing between devices is left to the user's sync tool (Obsidian Sync,
 * the Git plugin…); this class makes sure the plugin works with that:
 * - a data.json replaced by the sync tool is loaded again while Obsidian is running,
 * - a save never writes over a newer file it has not loaded yet,
 * - the file is only written when something really changed, so opening Obsidian alone
 *   does not create changes that conflict with the next pull,
 * - a file it cannot read is never replaced with a fresh game.
 */
export default class StorageManager {
    private plugin: PomodoroTimerPlugin
    private data: PluginData = { ...DEFAULT_PLUGIN_DATA }
    private saveTimer: number | null = null
    private isInitialized = false

    /** Canonical text of data.json when we last read or wrote it; null when there was no file. */
    private diskKey: string | null = null
    /** Something changed that is not on disk yet. */
    private dirty = false
    /** Saves that did not reach the disk since the last one that did. */
    private failedSaves = 0
    private saveNotice: Notice | null = null
    /** Set while publishing data that must not be saved on its own (a reload, the daily rollover). */
    private silent = false
    private settingsKey = ''
    /** Reads and writes run one at a time. */
    private queue: Promise<unknown> = Promise.resolve()

    public settingsStore: Writable<Settings> = PomodoroSettings.settings
    public gamificationStore: Writable<GamificationData> = gamificationStore

    constructor(plugin: PomodoroTimerPlugin) {
        this.plugin = plugin
    }

    public async initialize(): Promise<PluginData> {
        if (this.isInitialized) {
            return this.data
        }
        this.isInitialized = true

        const disk = await this.readDisk()
        if (disk.kind === 'unreadable') {
            // Starting a fresh game here would overwrite the player's real progress on the next save
            new Notice(
                disk.conflict
                    ? 'Pomodoro Timer Forest: data.json contains a sync conflict, so the plugin is paused to protect your progress. Resolve the conflict in your sync tool (keep one version of the file), then reload the plugin.'
                    : `Pomodoro Timer Forest: data.json is empty or damaged, so the plugin is paused to protect your progress. Restore the file from your sync history or a backup, then reload the plugin. If you have no copy, delete ${this.plugin.manifest.dir}/data.json and reload to start over.`,
                0,
            )
            throw new Error('data.json could not be read')
        }

        this.data = this.migrate(disk.kind === 'ok' ? disk.raw : null)
        this.diskKey = disk.kind === 'ok' ? disk.key : null
        // New or upgraded data needs writing once; data that loaded unchanged does not
        this.dirty = canonicalJson(this.data) !== this.diskKey

        this.silently(() => {
            this.settingsStore.set(this.data.settings)
            this.gamificationStore.set(this.data.gamification)
        })
        this.settingsKey = canonicalJson(this.data.settings)

        // Subscribe to changes and debounce save
        this.settingsStore.subscribe((newSettings) => {
            this.data.settings = newSettings
            // The settings tab re-publishes the same values when it is created; that is not a change
            const key = canonicalJson(newSettings)
            if (key === this.settingsKey) return
            this.settingsKey = key
            if (!this.silent) this.markChanged()
        })

        this.gamificationStore.subscribe((newGamification) => {
            if (newGamification === this.data.gamification) return
            this.data.gamification = newGamification
            if (!this.silent) this.markChanged()
        })

        if (this.dirty) this.requestSave()
        return this.data
    }

    public getSettings(): Settings {
        return this.data.settings
    }

    public getGamification(): GamificationData {
        return this.data.gamification
    }

    /**
     * `persist: false` keeps the change in memory only; it is written with the next real change.
     * Used for the daily rollover, which every device works out from the date by itself.
     */
    public updateGamification(updater: (state: GamificationData) => GamificationData, options: { persist?: boolean } = {}): void {
        const update = () => this.gamificationStore.update((state) => updater(state))
        if (options.persist === false) this.silently(update)
        else update()
    }

    public updateSettings(updater: (state: Settings) => Settings): void {
        this.settingsStore.update((state) => {
            const updated = updater(state)
            return updated
        })
    }

    /** Record that the current state must be saved, and save it shortly. */
    public markChanged(): void {
        this.dirty = true
        this.requestSave()
    }

    public requestSave(): void {
        if (this.saveTimer !== null) {
            window.clearTimeout(this.saveTimer)
        }
        this.saveTimer = window.setTimeout(() => {
            void this.forceSave()
        }, 500)
    }

    /** Write a pending change now, e.g. before the app goes to the background or is closed. */
    public flush(): Promise<void> {
        return this.forceSave()
    }

    public forceSave(): Promise<void> {
        if (this.saveTimer !== null) {
            window.clearTimeout(this.saveTimer)
            this.saveTimer = null
        }
        return this.enqueue(async () => {
            if (!this.dirty) return
            try {
                const disk = await this.readDisk()
                if (disk.kind === 'unreadable') return this.saveFailed() // the sync tool is mid-write or left a conflict
                if (disk.kind === 'ok' && disk.key !== this.diskKey) {
                    // The sync tool brought a newer file that was not loaded yet. It is the
                    // source of truth; writing now would throw away progress from the other device.
                    console.warn('[PomodoroForest] data.json changed on another device; loading it instead of saving over it.')
                    new Notice('Pomodoro Timer Forest: loaded progress synced from another device. Your last change on this device could not be kept.')
                    this.apply(disk.raw, disk.key)
                    return
                }
                this.data.settings = get(this.settingsStore)
                this.data.gamification = get(this.gamificationStore)
                const key = canonicalJson(this.data)
                // Before the write: a change made while it runs needs a save of its own
                this.dirty = false
                if (key !== this.diskKey) await this.plugin.saveData(this.data)
                this.diskKey = key
                this.saveRecovered()
            } catch (err) {
                this.dirty = true
                this.saveFailed()
                console.error('[PomodoroForest] Failed to save plugin data:', err)
            }
        })
    }

    /** The change stays pending and is tried again with the next check of the file; a second failure is worth telling. */
    private saveFailed(): void {
        if (++this.failedSaves !== 2) return
        this.saveNotice = new Notice('Pomodoro Timer Forest: your latest progress is not saved yet, because data.json cannot be read or written. Look for a sync conflict or a full disk. Saving is tried again every half minute while Obsidian is open.', 0)
    }

    private saveRecovered(): void {
        this.failedSaves = 0
        this.saveNotice?.hide()
        this.saveNotice = null
    }

    /**
     * Load data.json again if something other than this plugin changed it (a sync tool).
     * Cheap when nothing changed, and tries a save that failed again. Returns true when new data was loaded.
     */
    public reloadFromDisk(): Promise<boolean> {
        if (!this.isInitialized) return Promise.resolve(false)
        return this.enqueue(async () => {
            try {
                const disk = await this.readDisk()
                // Missing or half written: keep what we have; the next check sees the finished file
                if (disk.kind !== 'ok' || disk.key === this.diskKey) {
                    if (this.dirty) this.requestSave()
                    return false
                }
                this.apply(disk.raw, disk.key)
                return true
            } catch (err) {
                console.error('[PomodoroForest] Failed to reload plugin data:', err)
                return false
            }
        })
    }

    /** Replace the in-memory state with what is on disk, without saving it back. */
    private apply(raw: unknown, key: string): void {
        if (this.saveTimer !== null) {
            window.clearTimeout(this.saveTimer)
            this.saveTimer = null
        }
        const loaded = this.migrate(raw)
        this.diskKey = key
        this.dirty = false
        this.saveRecovered()
        this.silently(() => {
            this.settingsStore.set(loaded.settings)
            this.gamificationStore.set(loaded.gamification)
        })
        this.data = loaded
    }

    private silently(fn: () => void): void {
        const was = this.silent
        this.silent = true
        try {
            fn()
        } finally {
            this.silent = was
        }
    }

    private enqueue<T>(task: () => Promise<T>): Promise<T> {
        const run = this.queue.then(task)
        this.queue = run.catch(() => undefined)
        return run
    }

    /** Reads data.json itself (as plugin.loadData() does) so a damaged file can be told apart from a missing one. */
    private async readDisk(): Promise<DiskState> {
        const adapter = this.plugin.app.vault.adapter
        const path = `${this.plugin.manifest.dir}/data.json`
        if (!this.plugin.manifest.dir || !(await adapter.exists(path))) return { kind: 'missing' }
        const text = await adapter.read(path)
        // Emptied by a crash or a sync tool mid-write: the plugin itself never leaves it empty
        if (!text.trim()) return { kind: 'unreadable', conflict: false }
        try {
            const raw: unknown = JSON.parse(text)
            return raw === null ? { kind: 'missing' } : { kind: 'ok', raw, key: canonicalJson(raw) }
        } catch {
            return { kind: 'unreadable', conflict: /^<{7}( |$)/m.test(text) }
        }
    }

    private migrate(rawData: unknown): PluginData {
        if (!rawData || typeof rawData !== 'object') {
            return { version: CURRENT_DATA_VERSION, settings: { ...PomodoroSettings.DEFAULT_SETTINGS }, gamification: freshGamificationData() }
        }
        const raw = rawData as RawPluginData

        // Case 1: Already unified data format
        if (raw.version && raw.settings && raw.gamification) {
            return {
                version: CURRENT_DATA_VERSION,
                settings: cleanSettings(raw.settings),
                gamification: this.normalizeGamification(raw.gamification, raw.version),
            }
        }

        // Case 2: Legacy format (settings only or old stores attempt)
        const migrated: PluginData = { version: CURRENT_DATA_VERSION, settings: { ...PomodoroSettings.DEFAULT_SETTINGS }, gamification: freshGamificationData() }

        // Check if raw contains settings keys
        if (typeof raw.workLen === 'number') {
            migrated.settings = cleanSettings(rawData as Partial<Settings>)
        }

        // Check if raw contains old pointsData or old forest
        if (raw.pointsData) {
            migrated.gamification.sunlight = raw.pointsData.total || 150
            migrated.gamification.coins = Math.floor((raw.pointsData.total || 0) / 10)
        }

        if (Array.isArray(raw.forest) && raw.forest.length > 0) {
            raw.forest.forEach((oldPlant, idx) => {
                migrated.gamification.homestead.push({
                    id: `migrated_${idx}`,
                    itemType: 'tree',
                    itemId: oldPlant.name === 'Big Tree' ? 'ancient_oak' : (oldPlant.name === 'Flower' ? 'sunflower' : 'classic_pine'),
                    gridX: (idx + 1) % 5,
                    gridY: Math.floor((idx + 1) / 5),
                    level: oldPlant.level || 1,
                })
            })
        }

        return migrated
    }

    /** Fill in any fields added since the data was written, and repair inconsistent state. */
    private normalizeGamification(raw: Partial<GamificationData>, fromVersion: number): GamificationData {
        const base = freshGamificationData()
        const g: GamificationData = {
            ...base,
            ...raw,
            streak: { ...base.streak, ...(raw.streak || {}) },
            lifetimeStats: { ...base.lifetimeStats, ...(raw.lifetimeStats || {}) },
            preferences: { ...base.preferences, ...(raw.preferences || {}) },
            rewardedTaskKeys: raw.rewardedTaskKeys || base.rewardedTaskKeys,
            inventory: { ...(raw.inventory || {}) },
            homestead: Array.isArray(raw.homestead) ? raw.homestead : base.homestead,
            dailyLogs: raw.dailyLogs || {},
            boards: raw.boards && typeof raw.boards === 'object' ? raw.boards : {},
            achievements: raw.achievements || [],
            charter: normalizeCharter(raw.charter),
            requests: Array.isArray(raw.requests)
                ? raw.requests.filter(isRequest).map((r) => ({ ...r, progress: Math.max(0, Number(r.progress) || 0), reward: r.reward ?? requestReward(r.kind) }))
                : [],
            friendship: raw.friendship && typeof raw.friendship === 'object' ? { ...raw.friendship } : {},
            lastRequestDate: typeof raw.lastRequestDate === 'string' ? raw.lastRequestDate : '',
            satchel: cleanSatchel(raw.satchel),
            ornaments: Array.isArray(raw.ornaments) ? Array.from(new Set(raw.ornaments.filter((id): id is string => typeof id === 'string' && isOrnament(id)))) : [],
            pickups: Array.isArray(raw.pickups) ? raw.pickups.filter(isPickup).map((p) => ({ ...p, on: typeof p.on === 'string' ? p.on : '' })) : [],
            heartTree: null,
            chestPity: Math.max(0, Math.floor(Number(raw.chestPity) || 0)),
            islands: normalizeIslands(raw.islands),
        }
        // An ornament never arrives twice: one already found is not also waiting to be picked up
        g.pickups = g.pickups.filter((p, i) => !(isOrnament(p.itemId) && (g.ornaments.includes(p.itemId) || g.pickups.findIndex((q) => q.itemId === p.itemId) < i)))
        g.heartTree = normalizeHeartTree(raw.heartTree, g.ornaments)
        // The charter's rank is not worked out here: saves from before the charter start at
        // rank 0, and the engine's first update ranks them up through every chapter whose goals
        // their lifetime stats already meet, with one celebration for all of it.

        if (fromVersion < 3) {
            // v2 had every biome unlocked and awarded no XP; grant XP for past focus so
            // early adopters keep their progress, and let levels re-derive biome unlocks.
            g.xp = Math.max(g.xp || 0, g.lifetimeStats.totalFocusMinutes || 0)
            g.unlockedBiomes = ['meadow']
            if (g.activeBiome !== 'meadow') g.unlockedBiomes.push(g.activeBiome)
            // v2 buildings were unique & owned only while placed — keep the ids consistent
            g.unlockedBuildings = Array.from(
                new Set([...(g.unlockedBuildings || []), ...g.homestead.filter((i) => i.itemType === 'building').map((i) => i.itemId)]),
            )
        }

        // Items placed outside the plot (e.g. after a data edit) go back to inventory
        const size = Math.max(5, Math.min(8, g.landSize || 5))
        g.landSize = size
        g.homestead = g.homestead.filter((item) => {
            // The same goes for an island's land, and for anything on an island that is not there or not reached
            const island = getIsland(g, item.island)
            const land = item.island ? (island && isReached(island) ? landSizeOf(g, island.id) : 0) : size
            if (item.gridX < land && item.gridY < land) return true
            const key = `${item.itemType}:${item.itemId}`
            g.inventory[key] = (g.inventory[key] || 0) + 1
            return false
        })
        g.vitality = Math.max(0, Math.min(100, typeof g.vitality === 'number' ? g.vitality : base.vitality))
        // A Heart Tree that went back to the inventory waits to be chosen again; its bond is kept
        if (g.heartTree?.itemId && !g.homestead.some((i) => i.id === g.heartTree?.itemId && i.itemType === 'tree')) g.heartTree.itemId = null

        // Biomes are earned by level; make sure everything already earned is available
        const level = levelFromXp(g.xp || 0)
        for (const [biome, lvl] of Object.entries(BIOME_UNLOCK_LEVELS) as [BiomeType, number][]) {
            if (lvl <= level && !g.unlockedBiomes.includes(biome)) g.unlockedBiomes.push(biome)
        }
        return g
    }
}
