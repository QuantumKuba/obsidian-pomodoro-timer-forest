import type { Component, Menu } from 'obsidian'
import type { BoardCard } from './BoardModel'
import type { BoardView } from './BoardView'

/** The focused card's session, as its card shows it. */
export interface FocusInfo {
    running: boolean
    /** `12:34` */
    remaining: string
    /** Share of the session done, 0–1. */
    ratio: number
}

/** What every lane and card of a board shares. */
export interface BoardContext {
    view: BoardView
    render: (text: string, el: HTMLElement) => Component
    /** Days in an in-progress lane before a card is marked as stale; 0 for never. */
    staleDays: number
    filterTag: (tag: string) => void
    /** Opens a card's editor. */
    edit: (key: string) => void
    cardMenu: (card: BoardCard, e: MouseEvent | KeyboardEvent) => void
    toggleTimer: () => void
    /** Reads a short message out to screen readers. */
    announce: (message: string) => void
}

/** Opens a menu at the pointer, or under the control when it was opened from the keyboard. */
export function showMenu(menu: Menu, e: MouseEvent | KeyboardEvent): void {
    // A click from the keyboard is a MouseEvent at 0,0
    if (e instanceof MouseEvent && (e.clientX !== 0 || e.clientY !== 0)) {
        menu.showAtMouseEvent(e)
        return
    }
    const r = (e.currentTarget as HTMLElement | null)?.getBoundingClientRect()
    menu.showAtPosition(r ? { x: r.left, y: r.bottom + 4 } : { x: 0, y: 0 })
}
