export const VILLAGE_ZOOM_MIN = 1
export const VILLAGE_ZOOM_MAX = 2.5
export const VILLAGE_ZOOM_TOUCH_DEFAULT = 1.5

export function clampVillageZoom(value: number): number {
    if (!Number.isFinite(value)) return VILLAGE_ZOOM_MIN
    return Number(Math.max(VILLAGE_ZOOM_MIN, Math.min(VILLAGE_ZOOM_MAX, value)).toFixed(3))
}

export function initialVillageZoom(hasCoarsePointer: boolean): number {
    return hasCoarsePointer ? VILLAGE_ZOOM_TOUCH_DEFAULT : VILLAGE_ZOOM_MIN
}

export function centeredScrollOffset(anchor: number, contentSize: number, viewportSize: number): number {
    return anchoredScrollOffset(anchor, contentSize, viewportSize / 2, viewportSize)
}

export function anchoredScrollOffset(anchor: number, contentSize: number, viewportPoint: number, viewportSize: number): number {
    if (![anchor, contentSize, viewportPoint, viewportSize].every(Number.isFinite) || contentSize <= 0 || viewportSize <= 0) return 0
    const maxScroll = Math.max(0, contentSize - viewportSize)
    const normalizedAnchor = Math.max(0, Math.min(1, anchor))
    return Math.max(0, Math.min(maxScroll, normalizedAnchor * contentSize - viewportPoint))
}

export function pinchAnchor(
    scrollLeft: number,
    scrollTop: number,
    viewportPointX: number,
    viewportPointY: number,
    contentWidth: number,
    contentHeight: number,
): { x: number; y: number } {
    if (![scrollLeft, scrollTop, viewportPointX, viewportPointY, contentWidth, contentHeight].every(Number.isFinite) ||
        contentWidth <= 0 || contentHeight <= 0) {
        return { x: 0, y: 0 }
    }
    return {
        x: (scrollLeft + viewportPointX) / contentWidth,
        y: (scrollTop + viewportPointY) / contentHeight,
    }
}

export function pinchZoom(startZoom: number, startDistance: number, currentDistance: number): number {
    if (!Number.isFinite(startZoom) || !Number.isFinite(startDistance) || !Number.isFinite(currentDistance) ||
        startDistance <= 0 || currentDistance <= 0) {
        return clampVillageZoom(startZoom)
    }
    return clampVillageZoom(startZoom * currentDistance / startDistance)
}

export function clampedPanOffset(startOffset: number, delta: number, viewportSize: number, contentSize: number): number {
    if (![startOffset, delta, viewportSize, contentSize].every(Number.isFinite) || viewportSize <= 0) return 0
    const maxOffset = Math.max(0, contentSize - viewportSize)
    return Math.max(0, Math.min(maxOffset, startOffset + delta))
}

/** The part of a pan the map could not follow because it is already at its edge. */
export function panOverflow(startOffset: number, delta: number, viewportSize: number, contentSize: number): number {
    return delta - (clampedPanOffset(startOffset, delta, viewportSize, contentSize) - startOffset)
}

export function pointerMovementExceeded(
    startX: number,
    startY: number,
    currentX: number,
    currentY: number,
    threshold: number,
): boolean {
    if (![startX, startY, currentX, currentY, threshold].every(Number.isFinite) || threshold < 0) return false
    return Math.hypot(currentX - startX, currentY - startY) >= threshold
}
