<script lang="ts">
import { settings } from 'stores'
import { MAX_MINUTES } from 'Settings'

const updateLen = (key: 'workLen' | 'breakLen', min: number) => (e: Event) => {
    const target = e.target as HTMLInputElement
    const value = parseInt(target.value)
    settings.update((s) => {
        if (value >= min && value <= MAX_MINUTES) {
            s[key] = value
        }
        target.value = s[key].toString()
        return s
    })
}

type Flag = 'autostart' | 'notificationSound' | 'logFocused'
const FLAGS: { key: Flag; label: string }[] = [
    { key: 'autostart', label: 'Auto-start next session' },
    { key: 'notificationSound', label: 'Notification sound' },
    { key: 'logFocused', label: "Log to the focused task's note" },
]
// Every click in the row (the label, the switch or a key press on the checkbox) arrives here once;
// cancelling it stops the checkbox and the label toggling a second time
const flip = (key: Flag) => (e: MouseEvent) => {
    e.preventDefault()
    settings.update((s) => {
        s[key] = !s[key]
        return s
    })
}
</script>

<!-- Each row is a <label>, so the whole row is the hit target for its control -->
<div class="pomodoro-settings-wrapper">
    <div class="pomodoro-settings-list">
        <label class="pomodoro-settings-item">
            <span class="pomodoro-settings-label">Focus (minutes)</span>
            <input
                value={$settings.workLen}
                on:change={updateLen('workLen', 1)}
                min="1"
                max={MAX_MINUTES}
                type="number"
                inputmode="numeric"
            />
        </label>
        <label class="pomodoro-settings-item">
            <span class="pomodoro-settings-label">Break (minutes)</span>
            <input
                value={$settings.breakLen}
                on:change={updateLen('breakLen', 0)}
                min="0"
                max={MAX_MINUTES}
                type="number"
                inputmode="numeric"
            />
        </label>
        {#each FLAGS as f (f.key)}
            <label class="pomodoro-settings-item">
                <span class="pomodoro-settings-label">{f.label}</span>
                <!-- svelte-ignore a11y-click-events-have-key-events a11y-no-static-element-interactions -->
                <div class="checkbox-container" class:is-enabled={$settings[f.key]} on:click={flip(f.key)}>
                    <input type="checkbox" checked={$settings[f.key]} />
                </div>
            </label>
        {/each}
    </div>
</div>

<style>
.pomodoro-settings-wrapper,
.pomodoro-settings-list,
.pomodoro-settings-item {
    width: 100%;
}

.pomodoro-settings-wrapper {
    border: 1px solid var(--pf-hairline);
    border-radius: var(--pf-radius-m);
    overflow: hidden;
}

.pomodoro-settings-item {
    display: flex;
    gap: var(--pf-space-3);
    font-size: var(--pf-text-sub);
    align-items: center;
    justify-content: space-between;
    min-height: 36px;
    padding: var(--pf-space-1) var(--pf-space-4);
    cursor: pointer;
}

/* Touch: rows meet the 44pt minimum hit target */
:global(.is-mobile) .pomodoro-settings-item {
    min-height: 44px;
}

.pomodoro-settings-item + .pomodoro-settings-item {
    border-top: 1px solid var(--pf-hairline);
}

.pomodoro-settings-item input[type='number'] {
    width: 5em;
    font-size: inherit;
    font-variant-numeric: tabular-nums;
    border: 1px solid var(--pf-hairline);
    border-radius: var(--pf-radius-s);
    text-align: end;
    background: var(--background-modifier-form-field);
    box-shadow: none;
}

/* Obsidian's switch hides its checkbox, so show the keyboard focus on the switch */
.checkbox-container:has(input:focus-visible) {
    outline: 2px solid var(--background-modifier-border-focus);
    outline-offset: 2px;
}

/* 16px stops iOS from zooming the page when the field gets focus */
:global(.is-mobile) .pomodoro-settings-item input[type='number'] {
    font-size: 16px;
}

.pomodoro-settings-item input[type='number']:focus-visible {
    box-shadow: 0 0 0 2px var(--background-modifier-border-focus);
}
</style>
