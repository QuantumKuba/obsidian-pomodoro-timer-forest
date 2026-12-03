<script lang="ts">
import { settings } from 'stores'
import { setTooltip, Menu } from 'obsidian'
import Timer, { type Mode } from 'Timer'

export let store: Timer
let statusbar: HTMLElement
let mode: Mode | undefined

const toggleTimer = () => {
    store.toggleTimer()
}

$: {
    if (statusbar) {
        mode = $store.mode
        // setTooltip also sets aria-label, so this is the screen-reader name too
        const tooltip =
            ($store.hyperfocus
                ? `Hyperfocus, ${$store.elapsedHuman} so far`
                : `${mode === 'WORK' ? 'Focus' : 'Break'}, ${$store.remained.human} left`) +
            ($store.inSession && !$store.running ? ', paused' : '')
        setTooltip(statusbar, tooltip, { delay: 300, placement: 'top' })
    }
}

const onKey = (e: KeyboardEvent) => {
    if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault()
        toggleTimer()
    }
}

const ctxMenu = (e: MouseEvent) => {
    const menu = new Menu()
    menu.addItem((item) => {
        const p = $store.running
            ? 'Pause'
            : $store.inSession
              ? 'Resume'
              : 'Start'
        item.setTitle(p).onClick(() => {
            store.toggleTimer()
        })
    })

    if ($store.hyperfocus && $store.inSession) {
        menu.addItem((item) => {
            item.setTitle('Land hyperfocus (harvest tree)').onClick(() => {
                void store.land()
            })
        })
    } else {
        menu.addItem((item) => {
            item.setTitle('Reset').onClick(() => {
                store.reset()
            })
        })
    }

    menu.addItem((item) => {
        const modeTitle = `Switch to ${$store.mode === 'WORK' ? 'break' : 'focus'}`
        item.setTitle(modeTitle)
        item.onClick(() => {
            store.toggleMode()
        })
    })

    menu.addSeparator()

    menu.addItem((item) => {
        item.setTitle('Auto-start next session')
        item.setChecked($settings.autostart)
        item.onClick(() => {
            settings.update((s) => {
                s.autostart = !s.autostart
                return s
            })
        })
    })

    menu.addItem((item) => {
        item.setTitle('Notification sound')
        item.setChecked($settings.notificationSound)
        item.onClick(() => {
            settings.update((s) => {
                s.notificationSound = !s.notificationSound
                return s
            })
        })
    })

    // The menu key and Shift+F10 fire contextmenu with no pointer position
    if (e.clientX || e.clientY) {
        menu.showAtMouseEvent(e)
    } else {
        const r = statusbar.getBoundingClientRect()
        menu.showAtPosition({ x: r.left, y: r.top })
    }
}
</script>

{#if $settings.useStatusBarTimer}
    <span
        role="button"
        tabindex="0"
        on:click={toggleTimer}
        on:keydown={onKey}
        class="st-timer"
        bind:this={statusbar}
        on:contextmenu={ctxMenu}
    >
        <span class="item-icon" aria-hidden="true">
            {#if $store.hyperfocus}
                <svg
                    xmlns="http://www.w3.org/2000/svg"
                    width="16"
                    height="16"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    stroke-width="2"
                    stroke-linecap="round"
                    stroke-linejoin="round"
                    class="lucide lucide-waves"
                    ><path
                        d="M2 6c.6.5 1.2 1 2.5 1C7 7 7 5 9.5 5c2.6 0 2.4 2 5 2 2.5 0 2.5-2 5-2 1.3 0 1.9.5 2.5 1"
                    /><path
                        d="M2 12c.6.5 1.2 1 2.5 1 2.5 0 2.5-2 5-2 2.6 0 2.4 2 5 2 2.5 0 2.5-2 5-2 1.3 0 1.9.5 2.5 1"
                    /><path
                        d="M2 18c.6.5 1.2 1 2.5 1 2.5 0 2.5-2 5-2 2.6 0 2.4 2 5 2 2.5 0 2.5-2 5-2 1.3 0 1.9.5 2.5 1"
                    /></svg
                >
            {:else if $store.running}
                <svg
                    xmlns="http://www.w3.org/2000/svg"
                    width="16"
                    height="16"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    stroke-width="2"
                    stroke-linecap="round"
                    stroke-linejoin="round"
                    class="lucide lucide-timer"
                    ><line x1="10" x2="14" y1="2" y2="2" /><line
                        x1="12"
                        x2="15"
                        y1="14"
                        y2="11"
                    /><circle cx="12" cy="14" r="8" /></svg
                >
            {:else}
                <svg
                    xmlns="http://www.w3.org/2000/svg"
                    width="16"
                    height="16"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    stroke-width="2"
                    stroke-linecap="round"
                    stroke-linejoin="round"
                    class="lucide lucide-timer-off"
                    ><path d="M10 2h4" /><path
                        d="M4.6 11a8 8 0 0 0 1.7 8.7 8 8 0 0 0 8.7 1.7"
                    /><path
                        d="M7.4 7.4a8 8 0 0 1 10.3 1 8 8 0 0 1 .9 10.2"
                    /><path d="m2 2 20 20" /><path d="M12 12v-2" /></svg
                >
            {/if}
        </span>
        {$store.hyperfocus ? $store.elapsedHuman : $store.remained.human}
    </span>
{/if}

<style>
.item-icon {
    display: inline-flex;
    margin-inline-end: var(--pf-space-1);
}
.st-timer {
    display: inline-flex;
    align-items: center;
    font-variant-numeric: tabular-nums;
    border-radius: var(--pf-radius-s);
}
.st-timer:focus-visible {
    outline: 2px solid var(--background-modifier-border-focus);
    outline-offset: 2px;
}
</style>
