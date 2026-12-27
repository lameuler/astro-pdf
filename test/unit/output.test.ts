import { describe, expect, it } from 'vitest'

import { Page } from 'puppeteer'

import { resolveOutputEntries, splitOutputOptions } from '../../src/output.js'
import { makeLogger } from '../utils/index.js'

describe('resolveOutputEntries', () => {
    const page = Object.create(Page.prototype) as Page
    const logger = makeLogger()

    it('convert bare strings into options object', async () => {
        expect(await resolveOutputEntries<object>('path/file.ext', { page, logger }, {})).toStrictEqual([
            { path: 'path/file.ext' }
        ])
        expect(await resolveOutputEntries<object>('path/file.ext', { page, logger }, {})).toStrictEqual([
            { path: 'path/file.ext' }
        ])
        expect(await resolveOutputEntries<object>(['path/file.ext', 'file2'], { page, logger }, {})).toStrictEqual([
            { path: 'path/file.ext' },
            { path: 'file2' }
        ])
    })

    it('add base options to bare strings', async () => {})

    // undefined
    it('handles undefined', async () => {
        expect(await resolveOutputEntries<object>(undefined, { page, logger }, {})).toStrictEqual([])
        expect(await resolveOutputEntries<object>([undefined, undefined], { page, logger }, {})).toStrictEqual([])
        expect(
            await resolveOutputEntries<object>([undefined, 'path/file.ext', undefined], { page, logger }, {})
        ).toStrictEqual([{ path: 'path/file.ext' }])
    })

    // object

    // handles stuff from function (string, undefined etc)
})
