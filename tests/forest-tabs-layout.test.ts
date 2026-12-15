import { test } from 'node:test'
import { strict as assert } from 'node:assert'
import { readFileSync } from 'node:fs'

function styles(file: string): string {
    const source = readFileSync(file, 'utf8')
    const match = source.match(/<style>([\s\S]*?)<\/style>/)
    if (!match) throw new Error(`${file} should contain styles`)
    return match[1]
}

test('forest tab grids cannot force an overflow on narrow panes', () => {
    const market = styles('src/forest/MarketTab.svelte')
    const journey = styles('src/forest/JourneyTab.svelte')
    const isles = styles('src/forest/IslesTab.svelte')

    assert.match(market, /\.full \.grid \{[^}]*repeat\(auto-fill,\s*minmax\(min\(100%,\s*280px\),\s*1fr\)\)/)
    assert.match(market, /@container \(max-width:\s*420px\)[\s\S]*\.buy,\s*\.ghost/)
    assert.match(journey, /\.full\.pf-journey \{[^}]*repeat\(auto-fill,\s*minmax\(min\(100%,\s*340px\),\s*1fr\)\)/)
    assert.match(journey, /@container \(max-width:\s*420px\)[\s\S]*\.quest:not\(\.next\)[\s\S]*grid-template-columns/)
    assert.match(isles, /@container \(max-width:\s*700px\)[\s\S]*grid-template-columns:\s*minmax\(0,\s*1fr\)/)
    assert.match(isles, /@container \(max-width:\s*420px\)[\s\S]*\.chart\s*\{[^}]*flex-wrap:\s*wrap/)
})

test('mobile controls meet 44px touch targets in all three tabs', () => {
    const market = styles('src/forest/MarketTab.svelte')
    const journey = styles('src/forest/JourneyTab.svelte')
    const isles = styles('src/forest/IslesTab.svelte')

    assert.match(market, /:global\(\.is-mobile\)\.seg button|:global\(\.is-mobile\) \.seg button/)
    assert.match(market, /:global\(\.is-mobile\) \.buy/)
    assert.match(journey, /:global\(\.is-mobile\) \.all-ach summary \{[^}]*min-height:\s*44px/)
    assert.match(journey, /:global\(\.is-mobile\) \.export button \{[^}]*min-height:\s*44px/)
    assert.match(isles, /:global\(\.is-mobile\) \.kinds button/)
    assert.match(isles, /:global\(\.is-mobile\) \.row/)
    assert.match(isles, /:global\(\.is-mobile\) \.chart input/)
})

test('interactive tab controls expose pressed state', () => {
    const market = readFileSync('src/forest/MarketTab.svelte', 'utf8')
    const isles = readFileSync('src/forest/IslesTab.svelte', 'utf8')
    const journey = readFileSync('src/forest/JourneyTab.svelte', 'utf8')

    assert.match(market, /aria-pressed=\{section === 'seeds'\}/)
    assert.match(market, /aria-pressed=\{section === 'builds'\}/)
    assert.match(isles, /aria-pressed=\{kind === k\.id\}/)
    assert.match(isles, /aria-pressed=\{selectedId === isle\.id\}/)
    assert.match(journey, /disabled=\{!allDone \|\| board\.chestClaimed\}/)
})
