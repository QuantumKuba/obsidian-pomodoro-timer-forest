<script lang="ts">
import { afterUpdate, createEventDispatcher, onDestroy, onMount, tick } from 'svelte'
import { gamificationStore, pluginInstance, clockMinute, settings, charm, vitality, levelInfo, viewedIsland } from '../stores'
import { renderVillage, homesteadItemSprite, sceneLayout, tileAtPoint } from '../render/VillageScene'
import VillageLife from '../render/VillageLife'
import { SPECIES_SVGS, BUILDING_SVGS, BIOME_CONFIGS, ICONS, cropSvg } from '../assets/floraAssets'
import {
    getBuilding, getSpecies, getCrop, cropProgress, isRipePlot,
    CROPS, GARDEN_PLOT_ID, LAND_EXPANSIONS, BIOME_UNLOCK_LEVELS, TREE_MAX_LEVEL,
} from '../assets/floraCatalog'
import { perkText, saplingSellValue, TASK_WATERING_MINUTES } from '../services/Progression'
import { CHARTER_RANKS } from '../services/Charter'
import { getTreasure } from '../assets/treasureCatalog'
import { HEART_STAGES, heartStage } from '../services/HeartTree'
import HeartTreeCard from './HeartTreeCard.svelte'
import {
    ISLAND_LAND_LEVELS, bridgeProgress, focusLabel, frontier, getIsland, islandLandSize, islandLinks, islandName, islandView, isReached,
    masteryTitle, reachedIslands,
} from '../services/Islands'
import { anchoredScrollOffset, centeredScrollOffset, clampVillageZoom, clampedPanOffset, initialVillageZoom, panOverflow, pinchAnchor, pinchZoom, pointerMovementExceeded, VILLAGE_ZOOM_MIN } from './villageZoom'
import type { BiomeType, PlacedHomesteadItem, RewardEvent } from '../types/forest'

export let full = false

const dispatch = createEventDispatcher<{ market: void; isles: void }>()
const engine = pluginInstance?.forestEngine
const sceneId = `pfv${Math.random().toString(36).slice(2, 7)}`

let selectedId: string | null = null
let placingKey: string | null = null
let movingId: string | null = null

// The village tab shows one island at a time: the home village, or a reached island. Everything
// below works on that island's view of the game (its own land, ground and items).
$: world = $gamificationStore
$: here = getIsland(world, $viewedIsland)
$: islandId = here && isReached(here) ? here.id : null
$: g = islandView(world, islandId)
$: reached = reachedIslands(world)
$: horizon = frontier(world)
$: horizonBridge = horizon ? bridgeProgress(horizon) : null
$: selected = g.homestead.find((i) => i.id === selectedId) || null
// The sky only needs to move every few minutes; re-rendering less keeps things calm
$: skySlot = Math.floor($clockMinute.getTime() / 300_000)
// Selection/placement highlights are NOT part of the scene markup: changing them
// must not rebuild the SVG (that would restart every animation). See afterUpdate.
// Villagers and hens walk around unless motion is switched off; then they are drawn standing
const calm = typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches
$: live = !$settings.lowFps && !calm
$: sceneHtml = renderVillage(g, {
    interactive: true,
    date: new Date(skySlot * 300_000),
    still: $settings.lowFps,
    idPrefix: sceneId,
    liveActors: live,
    // Finds are left in the home village
    pickups: !islandId,
    island: islandId,
    seed: islandId ?? undefined,
    // The bridges to the neighbouring islands need room around the island: only the full page has it
    links: full ? islandLinks(world, islandId) : [],
})

const life = new VillageLife()
let frame: HTMLElement
let lifeLayer: HTMLElement
let stashEl: HTMLElement | null = null

interface DragState {
    item: PlacedHomesteadItem
    originX: number
    originY: number
    pointerId: number
    pointerType: string
    startX: number
    startY: number
    frameX: number
    frameY: number
    isDragging: boolean
    isLifting: boolean
    overStash: boolean
    targetTile: { x: number; y: number } | null
    isValidTarget: boolean
    landing: boolean
    stashing: boolean
}

interface SceneZoomAnchor {
    x: number
    y: number
    viewportX?: number
    viewportY?: number
}

interface PinchGesture {
    distance: number
    zoom: number
    anchor: { x: number; y: number }
}

interface PendingPinchUpdate {
    zoom: number
    anchor: SceneZoomAnchor
}

interface PanGesture {
    startX: number
    startY: number
    scrollLeft: number
    scrollTop: number
    /** The panel the village scrolls in, and where it was. */
    page: Element | null
    pageTop: number
    moved: boolean
}

let drag: DragState | null = null
let suppressNextClick = false
let sceneZoom = initialVillageZoom(typeof window.matchMedia === 'function' && window.matchMedia('(pointer: coarse)').matches)
let zoomAnchor: SceneZoomAnchor | null = null
let zoomFinishTimer: number | null = null
let pinch: PinchGesture | null = null
let pinchFrame: number | null = null
let pendingPinchUpdate: PendingPinchUpdate | null = null
let pinchZooming = false
let touchHoldTimer: number | null = null
let pan: PanGesture | null = null

function getItemSprite(item: PlacedHomesteadItem): string {
    if (item.itemType === 'building' && item.itemId === GARDEN_PLOT_ID) {
        return cropSvg(getCrop(item.cropId).id, cropProgress(item))
    }
    return homesteadItemSprite(item)
}

function playSound(type: 'pickup' | 'plant') {
    if (!$settings.forestSounds || !engine?.soundManager) return
    if (type === 'pickup') engine.soundManager.playPickup()
    else if (type === 'plant') engine.soundManager.playPlantSeed()
}

function getTileAtPoint(clientX: number, clientY: number): { x: number; y: number } | null {
    const under = document.elementFromPoint(clientX, clientY)
    const hitEl = under?.closest<SVGElement>('.pf-hit')
    if (hitEl && hitEl.dataset.x !== undefined && hitEl.dataset.y !== undefined) {
        return { x: Number(hitEl.dataset.x), y: Number(hitEl.dataset.y) }
    }
    if (!frame) return null
    const svg = frame.querySelector<SVGSVGElement>('svg.pf-scene')
    if (!svg) return null
    const pt = svg.createSVGPoint()
    pt.x = clientX
    pt.y = clientY
    const ctm = svg.getScreenCTM()
    if (!ctm) return null
    const svgPt = pt.matrixTransform(ctm.inverse())
    const L = sceneLayout(g.landSize)
    return tileAtPoint(L, svgPt.x, svgPt.y)
}

function updateDragTileHighlights() {
    if (!frame) return
    frame.querySelectorAll<SVGElement>('.pf-item').forEach((itemEl) => {
        const isSource = !!drag?.isDragging && itemEl.getAttribute('data-item') === drag.item.id
        itemEl.classList.toggle('pf-dragging-source', isSource)
    })
    frame.querySelectorAll<SVGElement>('.pf-hit').forEach((tile) => {
        const x = Number(tile.dataset.x)
        const y = Number(tile.dataset.y)
        const isTarget = !!drag?.isDragging && !drag.overStash && drag.targetTile && drag.targetTile.x === x && drag.targetTile.y === y
        const isValid = drag?.isValidTarget ?? false
        tile.classList.toggle('pf-drop-target', !!isTarget && isValid)
        tile.classList.toggle('pf-drop-invalid', !!isTarget && !isValid)
    })
}

function clearDragHighlights() {
    if (!frame) return
    frame.querySelectorAll<SVGElement>('.pf-item.pf-dragging-source').forEach((el) => {
        el.classList.remove('pf-dragging-source')
    })
    frame.querySelectorAll<SVGElement>('.pf-hit.pf-drop-target, .pf-hit.pf-drop-invalid').forEach((el) => {
        el.classList.remove('pf-drop-target', 'pf-drop-invalid')
    })
}

afterUpdate(() => {
    if (!frame) return
    if (live) life.sync(frame, lifeLayer, g, $settings.dailyGoal || 4)
    else life.clear()
    const occupied = new Set(g.homestead.map((i) => `${i.gridX},${i.gridY}`))
    const targeting = !!placingKey || !!movingId
    frame.querySelectorAll<SVGElement>('.pf-hit').forEach((tile) => {
        const x = Number(tile.dataset.x)
        const y = Number(tile.dataset.y)
        tile.classList.toggle('pf-selected', !!selected && selected.gridX === x && selected.gridY === y)
        tile.classList.toggle('pf-target', targeting && !occupied.has(`${x},${y}`))
        tile.classList.toggle('pf-cursor', !!cursor && cursor.x === x && cursor.y === y)
    })
    // A tile under a building is hidden by it: ring the building too
    frame.querySelectorAll<SVGElement>('.pf-item').forEach((el) => el.classList.toggle('pf-cursor-item', !!cursorItem && el.getAttribute('data-item') === cursorItem.id))
    if (drag?.isDragging) {
        updateDragTileHighlights()
    }
})

$: inventory = Object.entries(g.inventory)
    .filter(([, n]) => n > 0)
    .map(([key, count]) => {
        const [type, id] = key.split(':')
        const name = type === 'tree' ? getSpecies(id)?.name : getBuilding(id)?.name
        const svg = type === 'tree' ? SPECIES_SVGS[id] : BUILDING_SVGS[id]
        return { key, type, id, count, name: name || id, svg: svg || '', price: type === 'tree' ? saplingSellValue(id) : 0 }
    })
    .sort((a, b) => (a.type === b.type ? a.name.localeCompare(b.name) : a.type === 'building' ? -1 : 1))

$: nextLand = islandId ? undefined : LAND_EXPANSIONS.find((l) => l.size === g.landSize + 1)
$: islandNextLand = here && islandId ? ISLAND_LAND_LEVELS.find((l) => l > here.level && islandLandSize(l) > islandLandSize(here.level)) : undefined
$: freeTiles = g.landSize * g.landSize - g.homestead.filter((i) => i.gridX < g.landSize && i.gridY < g.landSize).length
$: placingName = placingKey ? inventory.find((i) => i.key === placingKey)?.name : ''

function itemName(item: PlacedHomesteadItem): string {
    return item.customName || (item.itemType === 'tree' ? getSpecies(item.itemId)?.name : getBuilding(item.itemId)?.name) || item.itemId
}

/** Sell one spare sapling (or the whole stack) and let go of it if it was being placed. */
function sell(inv: { key: string; id: string; count: number }, all = false) {
    const earned = engine?.sellSapling(inv.id, all ? inv.count : 1) ?? 0
    if (earned && placingKey === inv.key && !(($gamificationStore.inventory[inv.key] ?? 0) > 0)) placingKey = null
}

/** Pick ripe crops (all of them when no ids are given) and show what each plot gave. */
function harvest(ids?: string[]) {
    const picked = engine?.harvestCrops(ids) ?? []
    for (const crop of picked) {
        const plot = g.homestead.find((i) => i.id === crop.id)
        if (plot) life.pop({ x: plot.gridX, y: plot.gridY }, `+${crop.coins}`)
    }
    if (picked.length) life.cheer()
}

// The villagers celebrate the big moments with you
const CHEERS: Partial<Record<RewardEvent['kind'], string>> = {
    harvest: 'A new tree.',
    early: 'Task done.',
    levelup: 'The village grows.',
    chest: 'The chest is open.',
    quest: 'Quest done.',
    achievement: 'Well earned.',
    rank: 'A new chapter.',
    request: 'Thank you, neighbour.',
    treasure: 'A find.',
    heart: 'The Heart Tree looks well.',
    island: 'New land.',
}
const cheered = new Set<string>()
let watching = false
const stopWatching = engine?.rewardEvents.subscribe((events) => {
    for (const event of events) {
        if (cheered.has(event.id)) continue
        cheered.add(event.id)
        // Events from before this view opened were celebrated elsewhere; small things pass quietly
        if (watching && !event.minor && CHEERS[event.kind]) life.cheer(CHEERS[event.kind])
    }
})
watching = true

/** A find was clicked: it is picked up and rises from where it lay. */
function pickUp(el: Element) {
    const tile = { x: Number(el.getAttribute('data-px')), y: Number(el.getAttribute('data-py')) }
    for (const got of engine?.collectPickups([el.getAttribute('data-pickup') || '']) ?? []) {
        const t = getTreasure(got.itemId)
        if (t) life.sparkle(tile, t.iconSvg, t.name)
    }
}

function onSceneClick(e: MouseEvent) {
    if (zoomAnchor) return
    if (suppressNextClick) {
        suppressNextClick = false
        return
    }
    const find = (e.target as Element).closest('[data-pickup]')
    if (find && !placingKey && !movingId) {
        pickUp(find)
        return
    }
    const actor = (e.target as Element).closest('[data-actor]')
    if (actor && !placingKey && !movingId) {
        life.poke(actor.getAttribute('data-actor') || '')
        return
    }
    // A bridge leads somewhere: across it when it is finished, to the map while it is being built
    const link = (e.target as Element).closest('[data-link]')
    if (link && !placingKey && !movingId) {
        travel(link.getAttribute('data-link') || 'home')
        return
    }
    const el = (e.target as Element).closest('[data-x]')
    if (!el || !engine) {
        cancelModes()
        selectedId = null
        return
    }
    activateTile(Number(el.getAttribute('data-x')), Number(el.getAttribute('data-y')))
}

/** A tile was clicked, or chosen with the keyboard: place, move, select or harvest. */
function activateTile(x: number, y: number) {
    if (!engine) return
    const occupant = g.homestead.find((i) => i.gridX === x && i.gridY === y)

    if (placingKey) {
        if (occupant) {
            selectedId = occupant.id
            return
        }
        const key = placingKey
        if (engine.placeFromInventory(key, x, y, islandId)) {
            // Keep laying paths/brooks/saplings while there are more of the same
            if (!(($gamificationStore.inventory[key] ?? 0) > 0)) placingKey = null
            selectedId = null
        }
        return
    }
    if (movingId) {
        if (!occupant && engine.moveHomesteadItem(movingId, x, y)) {
            selectedId = movingId
            movingId = null
        }
        return
    }
    selectedId = occupant ? occupant.id : null
    // A ripe plot is picked with the same click that selects it
    if (occupant && isRipePlot(occupant)) harvest([occupant.id])
}

// Keyboard path into the scene: arrow keys walk a tile cursor, Enter or Space acts on that tile
let cursor: { x: number; y: number } | null = null
const ARROWS: Record<string, [number, number]> = { ArrowRight: [1, 0], ArrowLeft: [-1, 0], ArrowDown: [0, 1], ArrowUp: [0, -1] }
$: cursorItem = cursor ? g.homestead.find((i) => i.gridX === cursor?.x && i.gridY === cursor?.y) : undefined
$: cursorNote = cursor ? `Row ${cursor.y + 1}, column ${cursor.x + 1}: ${cursorItem ? itemName(cursorItem) : 'empty'}` : ''

function onFrameKey(e: KeyboardEvent) {
    if (e.altKey || e.ctrlKey || e.metaKey) return
    const step = ARROWS[e.key]
    const start = () => (selected ? { x: selected.gridX, y: selected.gridY } : { x: Math.floor(g.landSize / 2), y: Math.floor(g.landSize / 2) })
    if (step) {
        e.preventDefault()
        const c = cursor ?? start()
        const clamp = (n: number) => Math.max(0, Math.min(g.landSize - 1, n))
        cursor = cursor ? { x: clamp(c.x + step[0]), y: clamp(c.y + step[1]) } : c
    } else if (e.key === 'Enter' || e.key === ' ') {
        if (e.target !== frame) return
        e.preventDefault()
        if (cursor) activateTile(cursor.x, cursor.y)
        else cursor = start()
    }
}

/** Hand the keyboard to the scene, e.g. after choosing something to place */
function focusScene() {
    frame?.focus({ preventScroll: true })
}

function onPointerDown(e: PointerEvent) {
    if (!['mouse', 'pen', 'touch'].includes(e.pointerType) || e.button !== 0 || zoomAnchor || pinch) return
    if (e.pointerType === 'touch' && drag) return
    if (placingKey || movingId) return

    const target = e.target as Element
    if (target.closest('[data-pickup]') || target.closest('[data-actor]') || target.closest('.pf-stash-target')) return

    let item: PlacedHomesteadItem | null = null
    const itemEl = target.closest('[data-item]')
    if (itemEl) {
        const id = itemEl.getAttribute('data-item')
        item = g.homestead.find((i) => i.id === id) || null
    }
    if (!item) {
        const tileEl = target.closest('[data-x]')
        if (tileEl) {
            const x = Number(tileEl.getAttribute('data-x'))
            const y = Number(tileEl.getAttribute('data-y'))
            item = g.homestead.find((i) => i.gridX === x && i.gridY === y) || null
        }
    }
    if (!item) return

    const rect = frame.getBoundingClientRect()
    drag = {
        item,
        originX: item.gridX,
        originY: item.gridY,
        pointerId: e.pointerId,
        pointerType: e.pointerType,
        startX: e.clientX,
        startY: e.clientY,
        frameX: e.clientX - rect.left,
        frameY: e.clientY - rect.top,
        isDragging: false,
        isLifting: false,
        overStash: false,
        targetTile: null,
        isValidTarget: false,
        landing: false,
        stashing: false,
    }

    if (e.pointerType === 'touch') {
        touchHoldTimer = window.setTimeout(() => {
            if (drag?.pointerId === e.pointerId) startItemDrag()
        }, 350)
    }
}

function clearTouchHoldTimer() {
    if (touchHoldTimer !== null) {
        window.clearTimeout(touchHoldTimer)
        touchHoldTimer = null
    }
}

function startItemDrag() {
    if (!drag || drag.isDragging) return
    clearTouchHoldTimer()
    drag.isDragging = true
    drag.isLifting = true
    try {
        frame.setPointerCapture(drag.pointerId)
    } catch {}
    playSound('pickup')
    const pointerId = drag.pointerId
    window.setTimeout(() => {
        if (drag?.pointerId === pointerId) drag.isLifting = false
    }, 380)
}

function onPointerMove(e: PointerEvent) {
    if (!drag || drag.pointerId !== e.pointerId) return
    if (drag.landing || drag.stashing) return

    const rect = frame.getBoundingClientRect()
    drag.frameX = e.clientX - rect.left
    drag.frameY = e.clientY - rect.top

    if (!drag.isDragging) {
        if (drag.pointerType === 'touch') {
            if (pointerMovementExceeded(drag.startX, drag.startY, e.clientX, e.clientY, 8)) {
                clearTouchHoldTimer()
                drag = null
            }
            return
        }
        if (pointerMovementExceeded(drag.startX, drag.startY, e.clientX, e.clientY, 5)) {
            startItemDrag()
        } else {
            return
        }
    }
    if (drag.pointerType === 'touch') e.preventDefault()

    if (stashEl) {
        const sRect = stashEl.getBoundingClientRect()
        drag.overStash =
            e.clientX >= sRect.left - 16 &&
            e.clientX <= sRect.right + 16 &&
            e.clientY >= sRect.top - 16 &&
            e.clientY <= sRect.bottom + 16
    } else {
        drag.overStash = false
    }

    if (drag.overStash) {
        drag.targetTile = null
        drag.isValidTarget = false
    } else {
        const tile = getTileAtPoint(e.clientX, e.clientY)
        drag.targetTile = tile
        if (tile) {
            const isOrigin = tile.x === drag.originX && tile.y === drag.originY
            const movingId = drag.item.id
            const isFree = !g.homestead.some((i) => i.id !== movingId && i.gridX === tile.x && i.gridY === tile.y)
            drag.isValidTarget = isOrigin || isFree
        } else {
            drag.isValidTarget = false
        }
    }

    updateDragTileHighlights()
}

function onPointerUp(e: PointerEvent) {
    if (!drag || drag.pointerId !== e.pointerId) return

    clearTouchHoldTimer()
    try {
        frame.releasePointerCapture(e.pointerId)
    } catch {}

    if (!drag.isDragging) {
        drag = null
        return
    }

    suppressNextClick = true
    setTimeout(() => {
        suppressNextClick = false
    }, 150)

    const currentDrag = drag
    if (!currentDrag.targetTile && !currentDrag.overStash) {
        currentDrag.targetTile = { x: currentDrag.originX, y: currentDrag.originY }
        currentDrag.isValidTarget = true
    }

    if (currentDrag.overStash) {
        currentDrag.stashing = true
        playSound('pickup')
        life.pop({ x: currentDrag.originX, y: currentDrag.originY }, 'Stowed')
        setTimeout(() => {
            if (engine) engine.stowHomesteadItem(currentDrag.item.id)
            if (selectedId === currentDrag.item.id) selectedId = null
            drag = null
            clearDragHighlights()
        }, 240)
        return
    }

    if (currentDrag.targetTile && currentDrag.isValidTarget) {
        const { x, y } = currentDrag.targetTile
        if (x === currentDrag.originX && y === currentDrag.originY) {
            selectedId = currentDrag.item.id
            drag = null
            clearDragHighlights()
            return
        }
        if (engine && engine.moveHomesteadItem(currentDrag.item.id, x, y)) {
            selectedId = currentDrag.item.id
            playSound('plant')
            life.sparkle({ x, y }, getItemSprite(currentDrag.item), '✨')
            clearDragHighlights()
            drag = null
            return
        }
    }

    currentDrag.landing = true
    setTimeout(() => {
        drag = null
        clearDragHighlights()
    }, 220)
}

function onPointerCancel(e: PointerEvent) {
    if (drag && drag.pointerId === e.pointerId) {
        cancelDragGesture(e.pointerId)
    }
    pan = null
}

function cancelDragGesture(pointerId?: number) {
    if (!drag || (pointerId !== undefined && drag.pointerId !== pointerId)) return
    clearTouchHoldTimer()
    try {
        frame.releasePointerCapture(drag.pointerId)
    } catch {}
    drag = null
    clearDragHighlights()
}

function touchPoint(touches: TouchList): { x: number; y: number } {
    const rect = frame.getBoundingClientRect()
    return {
        x: (touches[0].clientX + touches[1].clientX) / 2 - rect.left - frame.clientLeft,
        y: (touches[0].clientY + touches[1].clientY) / 2 - rect.top - frame.clientTop,
    }
}

function touchDistance(touches: TouchList): number {
    return Math.hypot(touches[0].clientX - touches[1].clientX, touches[0].clientY - touches[1].clientY)
}

function onSceneTouchStart(e: TouchEvent) {
    if (placingKey || movingId) return
    if (e.touches.length === 2) {
        if (drag) cancelDragGesture(drag.pointerId)
        pan = null
        clearTouchHoldTimer()
        if (zoomAnchor) finishSceneZoom()
        const point = touchPoint(e.touches)
        pinch = {
            distance: Math.max(touchDistance(e.touches), 1),
            zoom: sceneZoom,
            anchor: pinchAnchor(
                frame.scrollLeft,
                frame.scrollTop,
                point.x,
                point.y,
                frame.scrollWidth,
                frame.scrollHeight,
            ),
        }
        pinchZooming = true
        e.preventDefault()
        return
    }
    if (e.touches.length !== 1 || pinch || pinchZooming) return
    if (drag?.isDragging) return
    const page = frame.closest('.view-content')
    pan = {
        startX: e.touches[0].clientX,
        startY: e.touches[0].clientY,
        scrollLeft: frame.scrollLeft,
        scrollTop: frame.scrollTop,
        page,
        pageTop: page?.scrollTop ?? 0,
        moved: false,
    }
}

function schedulePinchZoomFrame() {
    if (pinchFrame !== null) return
    pinchFrame = requestAnimationFrame(() => {
        pinchFrame = null
        const update = pendingPinchUpdate
        pendingPinchUpdate = null
        if (!update) {
            finishSceneZoom()
            if (!pinch) pinchZooming = false
            return
        }
        sceneZoom = update.zoom
        zoomAnchor = update.anchor
        void tick().then(() => {
            finishSceneZoom()
            if (!pinch) pinchZooming = false
        })
    })
}

function onSceneTouchMove(e: TouchEvent) {
    if (pinch && e.touches.length >= 2) {
        e.preventDefault()
        const point = touchPoint(e.touches)
        const next = pinchZoom(pinch.zoom, pinch.distance, touchDistance(e.touches))
        pendingPinchUpdate = {
            zoom: next,
            anchor: { ...pinch.anchor, viewportX: point.x, viewportY: point.y },
        }
        schedulePinchZoomFrame()
    } else if (drag?.pointerType === 'touch' && drag.isDragging) {
        e.preventDefault()
    } else if (pan && !drag && e.touches.length === 1) {
        e.preventDefault()
        const touch = e.touches[0]
        pan.moved = pan.moved ||
            pointerMovementExceeded(pan.startX, pan.startY, touch.clientX, touch.clientY, 8)
        frame.scrollLeft = clampedPanOffset(
            pan.scrollLeft,
            pan.startX - touch.clientX,
            frame.clientWidth,
            frame.scrollWidth,
        )
        const down = pan.startY - touch.clientY
        frame.scrollTop = clampedPanOffset(pan.scrollTop, down, frame.clientHeight, frame.scrollHeight)
        // Past the map's edge the panel scrolls instead: the map is most of a phone's screen
        if (pan.page) pan.page.scrollTop = pan.pageTop + panOverflow(pan.scrollTop, down, frame.clientHeight, frame.scrollHeight)
    }
}

function finishPinch() {
    if (!pinch) return
    pinch = null
    suppressNextClick = true
    window.setTimeout(() => {
        suppressNextClick = false
    }, 150)
    if (pendingPinchUpdate || zoomAnchor) schedulePinchZoomFrame()
    else pinchZooming = false
}

function onSceneTouchEnd(e: TouchEvent) {
    if (pinch && e.touches.length < 2) finishPinch()
    if (pan?.moved) {
        suppressNextClick = true
        window.setTimeout(() => {
            suppressNextClick = false
        }, 150)
    }
    pan = null
}

function onSceneTouchCancel() {
    clearTouchHoldTimer()
    if (drag) cancelDragGesture(drag.pointerId)
    pan = null
    if (pinchFrame !== null) {
        cancelAnimationFrame(pinchFrame)
        pinchFrame = null
    }
    pendingPinchUpdate = null
    pinch = null
    pinchZooming = false
    finishSceneZoom()
}

function onStashClick(e: MouseEvent) {
    if (drag?.isDragging) return
    e.stopPropagation()
    const invEl = frame?.closest('.pf-village')?.querySelector('.inventory')
    invEl?.scrollIntoView({ behavior: 'smooth', block: 'nearest' })
}

function finishSceneZoom() {
    if (zoomFinishTimer !== null) {
        window.clearTimeout(zoomFinishTimer)
        zoomFinishTimer = null
    }
    if (!frame || !zoomAnchor) return
    frame.scrollLeft = anchoredScrollOffset(zoomAnchor.x, frame.scrollWidth, zoomAnchor.viewportX ?? frame.clientWidth / 2, frame.clientWidth)
    frame.scrollTop = anchoredScrollOffset(zoomAnchor.y, frame.scrollHeight, zoomAnchor.viewportY ?? frame.clientHeight / 2, frame.clientHeight)
    zoomAnchor = null
}

function setSceneZoom(value: number, anchor?: SceneZoomAnchor) {
    if (!frame || drag) return
    const next = clampVillageZoom(value)
    if (next === sceneZoom) return
    zoomAnchor = anchor ?? {
        x: (frame.scrollLeft + frame.clientWidth / 2) / Math.max(frame.scrollWidth, 1),
        y: (frame.scrollTop + frame.clientHeight / 2) / Math.max(frame.scrollHeight, 1),
    }
    sceneZoom = next
    if (zoomFinishTimer !== null) window.clearTimeout(zoomFinishTimer)
    if (calm) requestAnimationFrame(finishSceneZoom)
    else zoomFinishTimer = window.setTimeout(finishSceneZoom, 240)
}

function onSceneZoomTransitionEnd(e: TransitionEvent) {
    if (e.target === e.currentTarget && e.propertyName === 'transform') finishSceneZoom()
}

function fitScene() {
    if (sceneZoom === VILLAGE_ZOOM_MIN) {
        if (frame) {
            frame.scrollLeft = 0
            frame.scrollTop = 0
        }
        return
    }
    setSceneZoom(VILLAGE_ZOOM_MIN, { x: 0, y: 0 })
}

export function startPlacing(key: string) {
    movingId = null
    selectedId = null
    placingKey = placingKey === key ? null : key
    if (placingKey) focusScene()
}

function cancelModes() {
    placingKey = null
    movingId = null
}

function onKey(e: KeyboardEvent) {
    if (e.key === 'Escape') {
        if (drag) {
            try {
                frame.releasePointerCapture(drag.pointerId)
            } catch {}
            drag = null
            clearDragHighlights()
        }
        pan = null
        clearTouchHoldTimer()
        cancelModes()
        selectedId = null
        cursor = null
    }
}

// Biomes earned by level, then the ones brought home from islands
$: BIOME_IDS = [
    ...(Object.keys(BIOME_UNLOCK_LEVELS) as BiomeType[]),
    ...world.unlockedBiomes.filter((b) => BIOME_UNLOCK_LEVELS[b] === undefined),
]

/** Go to an island (or home, for `home`). One that is not reached yet opens the map instead. */
function travel(key: string) {
    const target = key === 'home' ? null : getIsland(world, key)
    if (target && !isReached(target)) {
        dispatch('isles')
        return
    }
    cancelModes()
    selectedId = null
    viewedIsland.set(target ? target.id : null)
}

function selectBiome(id: string) {
    engine?.selectBiome(id as BiomeType)
}

onMount(() => {
    window.addEventListener('keydown', onKey)
    // Touch screens open zoomed in: start in the middle of the village, not at its left edge
    frame.scrollLeft = centeredScrollOffset(0.5, frame.scrollWidth, frame.clientWidth)
})
onDestroy(() => {
    window.removeEventListener('keydown', onKey)
    if (zoomFinishTimer !== null) window.clearTimeout(zoomFinishTimer)
    if (pinchFrame !== null) cancelAnimationFrame(pinchFrame)
    clearTouchHoldTimer()
    pan = null
    stopWatching?.()
    life.destroy()
    clearDragHighlights()
})

$: upgrade = selected && engine ? engine.getUpgradeInfo(selected) : null
$: selBuilding = selected?.itemType === 'building' ? getBuilding(selected.itemId) : undefined
$: maxLevel = selected?.itemType === 'tree' ? TREE_MAX_LEVEL : selBuilding?.maxLevel ?? 1
$: plot = selected?.itemType === 'building' && selected.itemId === GARDEN_PLOT_ID ? selected : null
$: crop = plot ? getCrop(plot.cropId) : null
$: ripeCount = g.homestead.filter(isRipePlot).length
$: isHeart = !!selected && selected.itemType === 'tree' && g.heartTree?.itemId === selected.id
</script>

<div class="pf-village" class:full>
    {#if world.islands?.length}
        <div class="isles">
            <button class="isle" class:active={!islandId} aria-pressed={!islandId} on:click={() => travel('home')}><span class="swatch biome-{world.activeBiome}"></span>Home</button>
            {#each reached as isle (isle.id)}
                <button class="isle" class:active={islandId === isle.id} aria-pressed={islandId === isle.id} title="{islandName(isle)}: {masteryTitle(isle.level)}, mastery {isle.level}" on:click={() => travel(isle.id)}>
                    <span class="swatch biome-{isle.biome}"></span>{islandName(isle)}
                </button>
            {/each}
            {#if horizon && horizonBridge}
                <button
                    class="isle far"
                    title={horizon.focus ? `The bridge to ${islandName(horizon)} grows with focus on ${focusLabel(horizon.focus)}` : 'An island is in sight. Decide what it stands for.'}
                    on:click={() => dispatch('isles')}>
                    {#if horizon.focus}
                        {islandName(horizon)}<span class="chip-prog">{Math.floor(horizonBridge.laid)}/{horizonBridge.target}</span>
                    {:else}
                        Land sighted<span class="chip-prog">chart it</span>
                    {/if}
                </button>
            {/if}
        </div>
    {/if}
    <div class="village-head">
        {#if here && islandId}
            <div class="isle-title">
                <span class="swatch biome-{here.biome}"></span>
                <strong>{islandName(here)}</strong>
                <span class="muted">{BIOME_CONFIGS[here.biome]?.name} · {masteryTitle(here.level)} · {focusLabel(here.focus)}</span>
            </div>
        {/if}
        <div class="village-stats">
            {#if ripeCount}
                <button class="harvest-all" title="Pick every ripe crop" on:click={() => harvest()}>Harvest {ripeCount}</button>
            {/if}
            <span title="Charm grows with every tree, building and upgrade"><b>{$charm}</b> charm</span>
            <span class="sep" aria-hidden="true">·</span>
            <span title={$vitality.blurb}>{$vitality.label}</span>
        </div>
    </div>

    <div class="layout">
        <!-- Pointer: click, drag to move, drop on the stash. Keyboard: arrows walk a tile cursor, Enter acts on it -->
        <!-- role=application is a focusable widget with its own keys; Svelte's lint counts it as non-interactive -->
        <!-- svelte-ignore a11y-no-noninteractive-tabindex a11y-no-noninteractive-element-interactions -->
        <div class="map-column">
            <div class="scene-zoom" role="group" aria-label="Village map controls">
                <output aria-live="polite" aria-label="Zoom level">{Math.round(sceneZoom * 100)}%</output>
                <button type="button" aria-label="Fit village to view" on:click={fitScene}>Fit</button>
            </div>
            <div class="scene-viewport">
                <div
                    class="scene-frame"
                    role="application"
                    aria-roledescription="village map"
                    aria-label="Village map. Pinch with two fingers to zoom; swipe to pan; tap an item to select it; press and hold an item to move it. Arrow keys move the tile cursor; Enter acts; Escape cancels."
                    tabindex="0"
                    bind:this={frame}
                    on:keydown={onFrameKey}
                    on:blur={() => (cursor = null)}
                    class:placing={placingKey || movingId}
                    class:is-dragging={drag?.isDragging}
                    class:zooming={zoomAnchor !== null}
                    class:pinching={pinchZooming}
                    on:click={onSceneClick}
                    on:touchstart|nonpassive={onSceneTouchStart}
                    on:touchmove|nonpassive={onSceneTouchMove}
                    on:touchend={onSceneTouchEnd}
                    on:touchcancel={onSceneTouchCancel}
                    on:pointerdown={onPointerDown}
                    on:pointermove={onPointerMove}
                    on:pointerup={onPointerUp}
                    on:pointercancel={onPointerCancel}
                >
                    <div class="scene-content" style="--village-zoom: {sceneZoom};" on:transitionend={onSceneZoomTransitionEnd}>
                        {@html sceneHtml}
                    </div>
                    <span class="pf-sr-only" aria-live="polite">{cursorNote}</span>
                </div>
                <div class="life-layer" bind:this={lifeLayer}></div>

                <!-- The stash: drop a piece on it to stow it; clicking it shows the inventory -->
                <div
                    class="pf-stash-target"
                    bind:this={stashEl}
                    class:active={drag?.isDragging}
                    class:hover={drag?.overStash}
                    on:click={onStashClick}
                    on:keydown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.stopPropagation(); onStashClick(new MouseEvent('click')) } }}
                    role="button"
                    tabindex="0"
                    aria-label="Stash: show the inventory, or drop a piece here to stow it"
                >
                    <div class="pf-stash-icon-wrap">
                        <svg class="pf-stash-svg" viewBox="0 0 36 36" fill="none" xmlns="http://www.w3.org/2000/svg">
                            <g class="pf-stash-chest">
                                <ellipse cx="18" cy="32" rx="14" ry="3.5" fill="rgba(0,0,0,0.18)"/>
                                <rect x="5" y="15" width="26" height="15" rx="3.5" fill="#8c5b36" stroke="#5a381e" stroke-width="1.2"/>
                                <line x1="5" y1="21" x2="31" y2="21" stroke="#5a381e" stroke-width="0.9" opacity="0.6"/>
                                <rect x="9" y="15" width="3" height="15" fill="#c99738"/>
                                <rect x="24" y="15" width="3" height="15" fill="#c99738"/>
                                <g class="pf-stash-lid">
                                    <path d="M4 16C4 10 9 6.5 18 6.5C27 6.5 32 10 32 16H4Z" fill="#a46d42" stroke="#5a381e" stroke-width="1.2"/>
                                    <rect x="9" y="7" width="3" height="9" fill="#c99738"/>
                                    <rect x="24" y="7" width="3" height="9" fill="#c99738"/>
                                    <path class="pf-stash-sprout" d="M18 6.5C18 3 22 2 24 3.5C24.5 5.5 21.5 6.5 18 6.5Z" fill="#78b948" stroke="#48782a" stroke-width="0.8"/>
                                </g>
                                <rect x="16" y="14" width="4" height="5.5" rx="1.2" fill="#ffe066" stroke="#b38600" stroke-width="0.8"/>
                                <circle cx="18" cy="16.5" r="0.9" fill="#664d00"/>
                            </g>
                        </svg>
                    </div>
                    <div class="pf-stash-label">
                        {#if drag?.overStash}
                            <span class="pf-stash-text highlight">Release to stow</span>
                        {:else if drag?.isDragging}
                            <span class="pf-stash-text ready">Drop to stow</span>
                        {:else}
                            <span class="pf-stash-text idle">Stash</span>
                        {/if}
                    </div>
                </div>

                <!-- Floating Drag Preview with Bouncy Lift Animation -->
                {#if drag && drag.isDragging}
                    <div
                        class="pf-drag-preview"
                        class:lifting={drag.isLifting}
                        class:stashing={drag.stashing}
                        class:landing={drag.landing}
                        class:over-stash={drag.overStash}
                        style="left: {drag.frameX}px; top: {drag.frameY}px;"
                    >
                        <div class="pf-drag-shadow"></div>
                        <div class="pf-drag-item">
                            {@html getItemSprite(drag.item)}
                            {#if isRipePlot(drag.item)}
                                <span class="pf-drag-badge">🌾</span>
                            {:else if drag.item.level > 1}
                                <span class="pf-drag-badge stars">★{drag.item.level}</span>
                            {/if}
                        </div>
                    </div>
                {/if}

                {#if placingKey || movingId}
                    <div class="mode-banner" role="status">
                        <span>{placingKey ? `Choose an empty tile for ${placingName}` : 'Choose an empty tile to move it to'}</span>
                        <button on:click|stopPropagation={cancelModes}>Done</button>
                    </div>
                {/if}
            </div>
        </div>

        <div class="side">
            {#if selected}
                <div class="inspector">
                    <div class="insp-head">
                        <div class="insp-art">{@html homesteadItemSprite(selected)}</div>
                        <div class="insp-info">
                            <h4>{itemName(selected)}</h4>
                            {#if maxLevel > 1}
                                <span class="stars">{'★'.repeat(selected.level)}<span class="dim">{'★'.repeat(Math.max(0, maxLevel - selected.level))}</span></span>
                            {/if}
                            {#if plot && crop}
                                {@const progress = cropProgress(plot)}
                                <p class="perk">
                                    {crop.icon} {crop.name} ·
                                    {progress >= 1 ? 'ready to harvest!' : `${Math.floor(plot.cropGrowth || 0)} of ${crop.growMinutes} focus minutes`}
                                </p>
                                <div class="crop-bar" class:ripe={progress >= 1}><div style="width:{Math.round(progress * 100)}%"></div></div>
                                <p class="perk next">Grows with every minute you focus. Each finished task waters it (+{TASK_WATERING_MINUTES}m). It never wilts.</p>
                            {:else if selBuilding?.charterRank}
                                <p class="perk next">Charter landmark, earned on becoming a {CHARTER_RANKS[selBuilding.charterRank]?.name}.</p>
                                {#if selBuilding.perk}<p class="perk">{perkText(selBuilding, selected.level)}</p>{/if}
                                {#if selBuilding.id === 'clock_tower'}<p class="perk next">It has struck {Math.floor(g.lifetimeStats.totalFocusMinutes / 60)} hours of your focus.</p>{/if}
                            {:else if selBuilding?.perk}
                                <p class="perk">{perkText(selBuilding, selected.level)}</p>
                                {#if !upgrade?.maxed}<p class="perk next">Next: {perkText(selBuilding, selected.level + 1)}</p>{/if}
                            {:else if selected.itemType === 'tree' && isHeart}
                                <p class="perk">♥ Your Heart Tree · {heartStage(g).name}</p>
                            {:else if selected.itemType === 'tree'}
                                <p class="perk">Grows fuller with care. Adds charm to your village.</p>
                            {:else}
                                <p class="perk">Adds charm to your village.</p>
                            {/if}
                        </div>
                    </div>
                    {#if isHeart}
                        <HeartTreeCard compact />
                    {/if}
                    {#if plot && crop}
                        <div class="crops">
                            {#each CROPS as c (c.id)}
                                {@const locked = $levelInfo.level < c.unlockLevel}
                                <button
                                    class="crop"
                                    class:active={c.id === crop.id}
                                    disabled={locked}
                                    title={locked
                                        ? `${c.name} unlock at level ${c.unlockLevel}`
                                        : `${c.name}: ${c.growMinutes} focus minutes for ${c.coins} coins and ${c.xp} XP. ${c.description}`}
                                    on:click={() => plot && engine?.plantCrop(plot.id, c.id)}>
                                    <span class="crop-icon">{c.icon}</span>
                                    <span class="crop-time">{locked ? `Lv ${c.unlockLevel}` : `${c.growMinutes}m`}</span>
                                </button>
                            {/each}
                        </div>
                    {/if}
                    <div class="insp-actions">
                        {#if plot && crop && cropProgress(plot) >= 1}
                            <button class="primary" on:click={() => plot && harvest([plot.id])}>
                                Harvest · {@html ICONS.coin}{crop.coins} +{crop.xp} XP
                            </button>
                        {:else if plot}
                            <!-- nothing to buy for a plot: it grows by itself -->
                        {:else if upgrade && !upgrade.maxed}
                            <button
                                class="primary"
                                disabled={g.sunlight < upgrade.sunlight || g.coins < upgrade.coins}
                                on:click={() => selected && engine?.upgradeHomesteadItem(selected.id)}>
                                {selected.itemType === 'tree' ? 'Nurture' : 'Upgrade'} · {@html ICONS.sunlight}{upgrade.sunlight} {@html ICONS.coin}{upgrade.coins}
                            </button>
                        {:else if upgrade?.maxed && maxLevel > 1}
                            <span class="maxed">Fully upgraded</span>
                        {/if}
                        {#if selected.itemType === 'tree' && !isHeart}
                            <button
                                class="heart-pick"
                                title={g.heartTree
                                    ? 'Choose this tree instead. Its bond, stage and ornaments come along; nothing is lost.'
                                    : `Look after this tree a little each day. It grows with you and carries the ornaments you find (+${HEART_STAGES[0].sunlightPct}% Sunlight to start).`}
                                on:click={() => selected && engine?.chooseHeartTree(selected.id)}>♥ Make this my Heart Tree</button>
                        {/if}
                        <button on:click={() => { movingId = selected?.id ?? null; placingKey = null; if (selected) cursor = { x: selected.gridX, y: selected.gridY }; focusScene() }}>Move</button>
                        <button on:click={() => { if (selected) engine?.stowHomesteadItem(selected.id); selectedId = null }}>Stow</button>
                    </div>
                </div>
            {/if}

            <div class="inventory">
                <div class="inv-head">
                    <span>Inventory</span>
                    <span class="muted">{freeTiles} free tile{freeTiles === 1 ? '' : 's'}</span>
                </div>
                {#if inventory.length === 0}
                    <p class="empty">
                        Nothing to place yet. Every finished focus session gives you a sapling of the tree you grew, and the
                        <button class="link" on:click={() => dispatch('market')}>market</button> sells buildings.
                    </p>
                {:else}
                    <div class="inv-grid">
                        {#each inventory as inv (inv.key)}
                            <div class="inv-cell">
                                <button class="inv-item {placingKey === inv.key ? 'active' : ''}" aria-pressed={placingKey === inv.key} title="Place {inv.name}" on:click={() => startPlacing(inv.key)}>
                                    <span class="inv-art">{@html inv.svg}</span>
                                    <span class="inv-count">×{inv.count}</span>
                                    <span class="inv-name">{inv.name}</span>
                                </button>
                                {#if inv.type === 'tree'}
                                    <button
                                        class="inv-sell"
                                        title="Sell a spare {inv.name} sapling for {inv.price} coin{inv.price === 1 ? '' : 's'}"
                                        on:click={() => sell(inv)}>
                                        Sell {@html ICONS.coin}{inv.price}
                                    </button>
                                    {#if inv.count > 1}
                                        <button
                                            class="inv-sell"
                                            title="Sell all {inv.count} {inv.name} saplings for {inv.price * inv.count} coins"
                                            on:click={() => sell(inv, true)}>
                                            Sell all
                                        </button>
                                    {/if}
                                {/if}
                            </div>
                        {/each}
                    </div>
                {/if}
            </div>

            {#if !islandId}
                <!-- The ground is set once in a while: it sits with the land, not in the header. Named, since colour alone says nothing -->
                <label class="land ground" title={BIOME_CONFIGS[g.activeBiome]?.description}>
                    <span>Ground</span>
                    <select value={g.activeBiome} on:change={(e) => selectBiome(e.currentTarget.value)}>
                        {#each BIOME_IDS as id}
                            {@const unlocked = g.unlockedBiomes.includes(id)}
                            <option value={id} disabled={!unlocked}>{BIOME_CONFIGS[id].name}{unlocked ? '' : ` · level ${BIOME_UNLOCK_LEVELS[id]}`}</option>
                        {/each}
                    </select>
                </label>
            {/if}
            {#if here && islandId}
                <div class="land">
                    <span>{g.landSize}×{g.landSize} of island</span>
                    <span class="muted">{islandNextLand ? `Grows at mastery ${islandNextLand}` : 'As large as an island gets'}</span>
                </div>
            {/if}
            {#if nextLand}
                <div class="land">
                    <span>Expand to {nextLand.size}×{nextLand.size}</span>
                    {#if $levelInfo.level < nextLand.unlockLevel}
                        <span class="muted">Level {nextLand.unlockLevel}</span>
                    {:else}
                        <button
                            disabled={g.sunlight < nextLand.sunlightCost || g.coins < nextLand.coinsCost}
                            on:click={() => engine?.expandLand()}>{@html ICONS.sunlight}{nextLand.sunlightCost} {@html ICONS.coin}{nextLand.coinsCost}</button>
                    {/if}
                </div>
            {/if}
        </div>
    </div>
</div>

<style>
.pf-village {
    display: flex;
    flex-direction: column;
    gap: var(--pf-space-2);
    min-width: 0;
}
.village-head {
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: var(--pf-space-2);
    flex-wrap: wrap;
}
/* Chips: the pick-one row of islands, selection shown by fill, not a glowing ring */
.isles {
    display: flex;
    gap: var(--pf-space-1);
    flex-wrap: wrap;
}
/* In the sidebar the chips scroll sideways instead of wrapping a lone chip onto its own line */
.pf-village:not(.full) .isles { flex-wrap: nowrap; overflow-x: auto; scrollbar-width: none; }
.pf-village:not(.full) .isles::-webkit-scrollbar { display: none; }
.isle {
    flex: none;
    display: inline-flex;
    align-items: center;
    gap: 6px;
    height: auto;
    min-height: 26px;
    max-width: 100%;
    padding: 2px 10px 2px 7px;
    font-size: var(--pf-text-footnote);
    border-radius: var(--pf-radius-pill);
    color: var(--text-muted);
    background: transparent;
    border: 1px solid var(--pf-hairline);
    box-shadow: none;
    cursor: pointer;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
    transition: background-color var(--pf-dur-fast) var(--pf-ease-out), color var(--pf-dur-fast) var(--pf-ease-out);
}
.isle:hover { color: var(--text-normal); background: var(--background-modifier-hover); }
.isle.active {
    color: var(--text-normal);
    font-weight: 600;
    background: var(--pf-surface-raised);
    border-color: var(--background-modifier-border-hover, var(--pf-hairline));
}
:global(.is-mobile) .isle { min-height: 44px; }
:global(.is-mobile) .ground select { height: 44px; }
.ground select {
    height: 26px;
    padding: 0 24px 0 8px;
    font-size: var(--pf-text-footnote);
    border-radius: var(--pf-radius-s);
}
.swatch {
    flex: none;
    width: 10px;
    height: 10px;
    border-radius: 50%;
    box-shadow: inset 0 0 0 1px rgba(0, 0, 0, 0.18);
}
.biome-meadow { background: linear-gradient(135deg, #93c96d, #5f9e45); }
.biome-sakura_garden { background: linear-gradient(135deg, #f7b6d0, #b8d88e); }
.biome-autumn_valley { background: linear-gradient(135deg, #f0a24a, #c6743f); }
.biome-alpine_frost { background: linear-gradient(135deg, #ffffff, #a4bccd); }
.biome-twilight_moss { background: linear-gradient(135deg, #7df9ff, #3f4d8f); }
.biome-coral_lagoon { background: linear-gradient(135deg, #f1dfae, #63c1bd); }
.biome-ember_highlands { background: linear-gradient(135deg, #ff9a3d, #4a3836); }
.biome-jade_marsh { background: linear-gradient(135deg, #a8d8c4, #3f866f); }
.isle.far { border-style: dashed; }
.isle-title {
    display: flex;
    align-items: center;
    gap: 6px;
    min-width: 0;
    font-size: 0.82rem;
}
.isle-title .muted { font-size: var(--pf-text-caption); color: var(--text-muted); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.village-stats {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 6px;
    font-size: var(--pf-text-footnote);
    color: var(--text-muted);
    font-variant-numeric: tabular-nums;
}
.village-stats b { color: var(--text-normal); font-weight: 600; }
.sep { color: var(--pf-text-tertiary); }
.chip-prog { color: var(--pf-text-tertiary); font-weight: 400; font-variant-numeric: tabular-nums; }
.layout {
    display: flex;
    flex-direction: column;
    gap: var(--pf-space-2);
}
.full .layout {
    flex-direction: row;
    align-items: flex-start;
}
.map-column {
    position: relative;
    min-width: 0;
}
.full .map-column {
    flex: 1 1 auto;
    min-width: 0;
}
.full .side {
    width: 300px;
    flex-shrink: 0;
}
.scene-zoom {
    position: absolute;
    top: 8px;
    left: 8px;
    z-index: 20;
    display: flex;
    align-items: center;
    justify-content: flex-start;
    gap: var(--pf-space-1);
    max-width: calc(100% - 16px);
    margin: 0;
    padding: 4px;
    border: 1px solid var(--pf-hairline);
    border-radius: var(--pf-radius-m);
    background: var(--background-primary);
    box-shadow: 0 2px 8px rgba(0, 0, 0, 0.28);
}
.scene-zoom output {
    min-width: 3.5em;
    text-align: center;
    font-variant-numeric: tabular-nums;
    color: var(--text-muted);
}
.scene-zoom button:focus-visible {
    outline: 2px solid var(--interactive-accent);
    outline-offset: 2px;
}
.scene-viewport {
    position: relative;
    min-width: 0;
    width: 100%;
}
.scene-frame {
    position: relative;
    min-width: 0;
    width: 100%;
    max-height: min(65vh, 640px);
    border-radius: var(--pf-radius-l);
    overflow: auto;
    border: 1px solid var(--pf-hairline);
    box-shadow: 0 6px 20px rgba(0, 0, 0, 0.1);
    touch-action: none;
}
.scene-content {
    position: relative;
    min-width: 100%;
    width: 100%;
    transform: scale(var(--village-zoom, 1));
    transform-origin: top left;
    transition: transform 180ms ease-out;
    will-change: transform;
}
.scene-frame.zooming .scene-content { pointer-events: none; }
.scene-frame.pinching .scene-content { transition: none; }
.scene-frame:focus { outline: none; }
.scene-frame:focus-visible { outline: 2px solid var(--interactive-accent); outline-offset: 2px; }
.scene-frame.placing { box-shadow: 0 0 0 2px var(--interactive-accent); }
.scene-frame.is-dragging { cursor: grabbing !important; user-select: none; }
.scene-frame.is-dragging :global(.pf-hit),
.scene-frame.is-dragging :global(.pf-item) { cursor: grabbing !important; }

/* ---- Corner Stash Target ---- */
.pf-stash-target {
    position: absolute;
    top: 10px;
    right: 10px;
    z-index: 15;
    display: inline-flex;
    align-items: center;
    gap: 7px;
    padding: 5px 10px 5px 7px;
    border-radius: 999px;
    background: rgba(255, 253, 246, 0.88);
    backdrop-filter: blur(8px);
    -webkit-backdrop-filter: blur(8px);
    border: 1.5px solid rgba(198, 156, 88, 0.45);
    box-shadow: 0 4px 14px rgba(0, 0, 0, 0.12), inset 0 1px 0 rgba(255, 255, 255, 0.8);
    cursor: pointer;
    user-select: none;
    transition: all 0.25s cubic-bezier(0.34, 1.56, 0.64, 1);
    transform-origin: center right;
}

.pf-stash-target:hover {
    border-color: #c9a25a;
    box-shadow: 0 6px 18px rgba(0, 0, 0, 0.16);
    transform: translateY(-1px) scale(1.03);
}

.pf-stash-target.active {
    background: #fffdf2;
    border-color: #e5b342;
    box-shadow: 0 0 0 2px rgba(229, 179, 66, 0.3), 0 8px 20px rgba(212, 160, 48, 0.25);
    transform: scale(1.06);
    animation: pf-stash-gentle-pulse 2s ease-in-out infinite;
}

.pf-stash-target.hover {
    background: #fff7d6;
    border-color: #f59e0b;
    box-shadow: 0 0 0 4px rgba(245, 158, 11, 0.4), 0 10px 25px rgba(245, 158, 11, 0.4);
    transform: scale(1.18) rotate(-3deg);
    animation: pf-stash-wobble 0.5s ease-in-out infinite alternate;
}

.pf-stash-icon-wrap {
    position: relative;
    width: 26px;
    height: 26px;
    display: flex;
    align-items: center;
    justify-content: center;
    flex-shrink: 0;
}

.pf-stash-svg {
    width: 100%;
    height: 100%;
    display: block;
    filter: drop-shadow(0 2px 3px rgba(0, 0, 0, 0.2));
    transition: transform 0.2s cubic-bezier(0.34, 1.56, 0.64, 1);
}

.pf-stash-lid {
    transform-origin: 4px 16px;
    transition: transform 0.25s cubic-bezier(0.34, 1.56, 0.64, 1);
}

.pf-stash-target:hover .pf-stash-lid,
.pf-stash-target.active .pf-stash-lid {
    transform: rotate(-10deg);
}

.pf-stash-target.hover .pf-stash-lid {
    transform: rotate(-28deg);
}

.pf-stash-target:focus-visible { outline: 2px solid var(--interactive-accent); outline-offset: 2px; }

.pf-stash-label {
    display: flex;
    align-items: center;
    font-size: 0.75rem;
    font-weight: 700;
    line-height: 1;
    white-space: nowrap;
}

.pf-stash-text.idle {
    color: #6d4c1b;
}

.pf-stash-text.ready {
    color: #925805;
    animation: pf-text-pulse 1.2s ease-in-out infinite alternate;
}

.pf-stash-text.highlight {
    color: #b45309;
    font-size: 0.78rem;
    font-weight: 800;
}

@keyframes pf-stash-gentle-pulse {
    0%, 100% { transform: scale(1.06); }
    50% { transform: scale(1.09); }
}

@keyframes pf-stash-wobble {
    0% { transform: scale(1.18) rotate(-4deg); }
    100% { transform: scale(1.22) rotate(2deg); }
}

@keyframes pf-text-pulse {
    0% { opacity: 0.8; }
    100% { opacity: 1; }
}

/* ---- Drag Preview Floating Piece & Bouncy Lift ---- */
.pf-drag-preview {
    position: absolute;
    pointer-events: none;
    z-index: 60;
    transform: translate(-50%, -75%);
    will-change: left, top, transform;
    display: flex;
    flex-direction: column;
    align-items: center;
}

.pf-drag-shadow {
    position: absolute;
    bottom: -2px;
    left: 50%;
    width: 48px;
    height: 16px;
    margin-left: -24px;
    border-radius: 50%;
    background: radial-gradient(ellipse at center, rgba(0, 0, 0, 0.4) 0%, rgba(0, 0, 0, 0) 70%);
    opacity: 0.35;
    transform: scale(0.85);
    transition: transform 0.2s ease, opacity 0.2s ease;
}

.pf-drag-item {
    position: relative;
    width: 68px;
    height: 68px;
    display: flex;
    align-items: center;
    justify-content: center;
    transform-origin: 50% 82%;
    animation: pf-drag-float 2.4s ease-in-out infinite alternate;
}

.pf-drag-item :global(svg) {
    width: 100%;
    height: 100%;
    display: block;
    filter: drop-shadow(0 8px 16px rgba(0, 0, 0, 0.32));
}

.pf-drag-badge {
    position: absolute;
    top: 2px;
    right: 2px;
    padding: 1px 5px;
    font-size: var(--pf-text-caption);
    font-weight: 800;
    border-radius: 99px;
    background: #ffc107;
    color: #4a2d00;
    box-shadow: 0 2px 4px rgba(0, 0, 0, 0.2);
}

.pf-drag-preview.lifting .pf-drag-item {
    animation: pf-lift-bounce 0.42s cubic-bezier(0.34, 1.56, 0.64, 1) forwards;
}

.pf-drag-preview.lifting .pf-drag-shadow {
    animation: pf-shadow-lift 0.42s ease-out forwards;
}

.pf-drag-preview.over-stash .pf-drag-item {
    transform: scale(0.88) translateY(-10px) rotate(6deg);
    filter: brightness(1.15) drop-shadow(0 0 10px rgba(255, 215, 0, 0.8));
    transition: transform 0.2s cubic-bezier(0.34, 1.56, 0.64, 1);
}

.pf-drag-preview.stashing .pf-drag-item {
    transform: scale(0.12) translateY(24px) rotate(360deg);
    opacity: 0;
    transition: all 0.24s cubic-bezier(0.55, 0, 0.8, 0.5);
}

.pf-drag-preview.landing .pf-drag-item {
    animation: pf-drop-land 0.26s cubic-bezier(0.34, 1.56, 0.64, 1) forwards;
}

@keyframes pf-lift-bounce {
    0% {
        transform: scale(0.92) translateY(6px);
    }
    30% {
        transform: scale(1.22, 0.82) translateY(2px);
    }
    65% {
        transform: scale(0.92, 1.18) translateY(-28px) rotate(-3deg);
    }
    85% {
        transform: scale(1.08, 0.95) translateY(-14px) rotate(2deg);
    }
    100% {
        transform: scale(1.05) translateY(-18px) rotate(0deg);
    }
}

@keyframes pf-drag-float {
    0% {
        transform: scale(1.05) translateY(-18px) rotate(-1.5deg);
    }
    50% {
        transform: scale(1.08) translateY(-24px) rotate(1.5deg);
    }
    100% {
        transform: scale(1.05) translateY(-18px) rotate(-1.5deg);
    }
}

@keyframes pf-shadow-lift {
    0% { transform: scale(1.1); opacity: 0.6; }
    30% { transform: scale(1.2); opacity: 0.7; }
    100% { transform: scale(0.85); opacity: 0.35; }
}

@keyframes pf-drop-land {
    0% {
        transform: scale(1.05) translateY(-18px);
    }
    50% {
        transform: scale(1.18, 0.82) translateY(4px);
    }
    80% {
        transform: scale(0.96, 1.04) translateY(-2px);
    }
    100% {
        transform: scale(1) translateY(0);
    }
}

@media (prefers-reduced-motion: reduce) {
    .pf-drag-item,
    .pf-drag-preview.lifting .pf-drag-item,
    .pf-stash-target.active,
    .pf-stash-target.hover {
        animation: none !important;
        transform: none !important;
    }
}
.scene-frame.placing { box-shadow: 0 0 0 2px var(--interactive-accent); }
/* While placing or moving, clicks go to the tiles, not to whoever stands on them */
.scene-frame.placing :global(.pf-actor),
.scene-frame.placing :global(.pf-pickup) { pointer-events: none; }
.scene-viewport .pf-stash-target { z-index: 15; }
.life-layer {
    position: absolute;
    inset: 0;
    overflow: hidden;
    pointer-events: none;
}
.life-layer :global(.pf-bubble) {
    position: absolute;
    left: 0;
    top: 0;
    max-width: 150px;
    padding: 4px 9px;
    border-radius: 10px;
    font-size: 0.72rem;
    line-height: 1.25;
    text-align: center;
    color: #3a2c1a;
    background: #fffdf6;
    box-shadow: 0 3px 10px rgba(0, 0, 0, 0.28);
    animation: pf-bubble-in 0.18s ease-out;
}
.life-layer :global(.pf-bubble)::after {
    content: '';
    position: absolute;
    left: 50%;
    bottom: -4px;
    width: 8px;
    height: 8px;
    margin-left: -4px;
    background: inherit;
    transform: rotate(45deg);
}
.life-layer :global(.pf-pop) {
    position: absolute;
    display: flex;
    align-items: center;
    gap: 3px;
    font-size: 0.85rem;
    font-weight: 800;
    color: #fff;
    text-shadow: 0 1px 3px rgba(0, 0, 0, 0.7);
    transform: translate(-50%, -100%);
    animation: pf-pop-rise 1.4s ease-out forwards;
}
.life-layer :global(.pf-find) {
    font-size: 0.75rem;
    font-weight: 700;
    color: #fffbe6;
    text-shadow: 0 1px 3px rgba(0, 0, 0, 0.75);
    animation-duration: 1.6s;
}
.life-layer :global(.pf-find-art) {
    width: 22px;
    height: 22px;
    filter: drop-shadow(0 0 4px rgba(255, 236, 170, 0.9));
}
.life-layer :global(.pf-find-art svg) { width: 100%; height: 100%; display: block; }
.life-layer :global(.pf-pop-coin) {
    width: 0.8em;
    height: 0.8em;
    border-radius: 50%;
    background: radial-gradient(circle at 35% 30%, #fff1b8, #ffc94a 55%, #e19b16);
    box-shadow: 0 1px 2px rgba(0, 0, 0, 0.5);
}
@keyframes -global-pf-bubble-in {
    from { opacity: 0; scale: 0.7; }
    to { opacity: 1; scale: 1; }
}
@keyframes -global-pf-pop-rise {
    0% { opacity: 0; translate: 0 6px; }
    15% { opacity: 1; }
    70% { opacity: 1; }
    100% { opacity: 0; translate: 0 -34px; }
}
/* The one action in the header: accent-filled, like the badge on the Village tab that points here */
.harvest-all {
    height: 24px;
    padding: 0 10px;
    font-size: var(--pf-text-footnote);
    font-weight: 600;
    border-radius: var(--pf-radius-pill);
    color: var(--text-on-accent);
    background: var(--interactive-accent);
    box-shadow: none;
    cursor: pointer;
}
.harvest-all:hover { background: var(--interactive-accent-hover, var(--interactive-accent)); }
:global(.is-mobile) .harvest-all { height: 44px; padding: 0 16px; }
.crop-bar {
    height: 5px;
    margin-top: 5px;
    border-radius: 9px;
    overflow: hidden;
    background: var(--background-modifier-border);
}
.crop-bar div {
    height: 100%;
    border-radius: 9px;
    background: linear-gradient(90deg, #8bc34a, #5a9e3a);
    transition: width 0.4s;
}
.crop-bar.ripe div { background: linear-gradient(90deg, #ffd54f, #ffb300); }
.crops {
    display: grid;
    grid-template-columns: repeat(4, 1fr);
    gap: 6px;
    margin-top: 10px;
}
.crop {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 1px;
    height: auto;
    padding: 5px 2px 4px;
    border-radius: 9px;
    background: var(--background-primary);
    border: 1px solid var(--background-modifier-border);
    cursor: pointer;
}
.crop.active { border-color: var(--interactive-accent); box-shadow: 0 0 0 1px var(--interactive-accent); }
.crop:disabled { cursor: default; }
.crop:disabled .crop-icon { opacity: 0.4; filter: grayscale(1); }
.crop-icon { font-size: 1.05rem; line-height: 1.2; }
.crop-time { font-size: var(--pf-text-caption); color: var(--text-muted); font-variant-numeric: tabular-nums; }
.mode-banner {
    position: absolute;
    left: 8px;
    right: 8px;
    bottom: 8px;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    padding: 6px 10px;
    border-radius: var(--pf-radius-m);
    font-size: var(--pf-text-footnote);
    background: rgba(20, 24, 22, 0.78);
    color: #fff;
    backdrop-filter: blur(4px);
}
.mode-banner button {
    font-size: var(--pf-text-footnote);
    padding: 2px 10px;
}
.side {
    display: flex;
    flex-direction: column;
    gap: var(--pf-space-2);
}
.inspector, .inventory, .land {
    border-radius: var(--pf-radius-l);
    padding: var(--pf-space-3);
    background: var(--pf-surface-raised);
    border: 1px solid var(--pf-hairline);
}
.insp-head {
    display: flex;
    gap: 10px;
}
.insp-art {
    width: 64px;
    height: 64px;
    flex-shrink: 0;
}
.insp-art :global(svg) { width: 100%; height: 100%; }
.insp-info h4 { margin: 0 0 2px; font-size: 0.9rem; }
.stars { color: var(--pomodoro-forest-coin); font-size: var(--pf-text-sub); letter-spacing: 1px; }
.stars .dim { color: var(--background-modifier-border); }
.perk { margin: 4px 0 0; font-size: var(--pf-text-footnote); color: var(--text-normal); font-weight: 500; line-height: 1.35; }
.perk.next { color: var(--text-muted); font-weight: 400; }
.insp-actions {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
    margin-top: 10px;
}
.insp-actions button { font-size: var(--pf-text-footnote); padding: 4px 12px; }
.insp-actions .primary {
    flex: 1 1 100%;
    background: var(--interactive-accent);
    color: var(--text-on-accent);
}
.insp-actions .primary:disabled { opacity: 0.5; }
.maxed { flex: 1 1 100%; font-size: var(--pf-text-footnote); color: var(--text-muted); font-weight: 600; }
.insp-actions .heart-pick {
    flex: 1 1 100%;
    border: 1px solid color-mix(in srgb, var(--pf-growth) 45%, transparent);
    background: color-mix(in srgb, var(--pf-growth) 10%, transparent);
}
.inv-head {
    display: flex;
    justify-content: space-between;
    align-items: baseline;
    font-size: var(--pf-text-sub);
    font-weight: 600;
    margin-bottom: var(--pf-space-2);
}
.muted { color: var(--text-muted); font-weight: 400; font-size: var(--pf-text-footnote); font-variant-numeric: tabular-nums; }
.empty { margin: 0; font-size: var(--pf-text-footnote); color: var(--text-muted); line-height: 1.4; }
.link {
    display: inline;
    height: auto;
    padding: 0;
    border: none;
    box-shadow: none;
    background: none;
    font: inherit;
    color: var(--text-accent);
    text-decoration: underline;
    text-underline-offset: 2px;
    cursor: pointer;
}
.inv-grid {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(72px, 1fr));
    gap: var(--pf-space-2);
}
.inv-cell { display: flex; flex-direction: column; gap: 3px; }
.inv-sell {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 2px;
    height: auto;
    padding: 2px 4px;
    font-size: var(--pf-text-caption);
    font-weight: 600;
    font-variant-numeric: tabular-nums;
    border-radius: var(--pf-radius-s);
    cursor: pointer;
}
.inv-sell :global(svg) { width: 11px; height: 11px; }
/* Sell and Sell all stack 3px apart, so overlapping invisible hit areas would be ambiguous: real 44pt height on touch */
:global(body.is-mobile) .inv-sell { min-height: 44px; }
.inv-item {
    position: relative;
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 2px;
    height: auto;
    padding: 6px 4px 4px;
    border-radius: var(--pf-radius-m);
    background: var(--background-primary);
    border: 1px solid var(--pf-hairline);
    box-shadow: none;
    cursor: pointer;
    transition: border-color var(--pf-dur-fast) var(--pf-ease-out);
}
.inv-item:hover { border-color: var(--background-modifier-border-hover, var(--interactive-accent)); }
.inv-item.active { border-color: var(--interactive-accent); box-shadow: 0 0 0 2px var(--interactive-accent); }
.inv-art { width: 38px; height: 38px; }
.inv-art :global(svg) { width: 100%; height: 100%; }
.inv-count {
    position: absolute;
    top: 3px;
    right: 5px;
    font-size: var(--pf-text-caption);
    font-weight: 600;
    font-variant-numeric: tabular-nums;
    color: var(--text-muted);
}
/* Up to two lines, so "Cherry Blossom" or "Stone Lantern" reads whole in a narrow cell */
.inv-name {
    display: -webkit-box;
    -webkit-box-orient: vertical;
    -webkit-line-clamp: 2;
    max-width: 100%;
    min-height: 2.4em;
    overflow: hidden;
    font-size: var(--pf-text-caption);
    line-height: 1.2;
    text-align: center;
    overflow-wrap: break-word;
    color: var(--text-muted);
}
.land {
    display: flex;
    justify-content: space-between;
    align-items: center;
    font-size: var(--pf-text-footnote);
}
.land button { font-size: var(--pf-text-footnote); padding: 3px 8px; font-variant-numeric: tabular-nums; }
.insp-actions .primary :global(svg), .land button :global(svg) { width: 13px; height: 13px; vertical-align: -2px; }

@container (max-width: 700px) {
    .full .layout { flex-direction: column; }
    .full .map-column { width: 100%; }
    .full .side { width: 100%; }
}
@media (prefers-reduced-motion: reduce) {
    .scene-content { transition: none; }
}
</style>
