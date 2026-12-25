import { inspect } from 'node:util'

import { yellow } from 'kleur/colors'

import { Logger } from './logger.js'

export async function attemptTask<T>(
    task: () => T | Promise<T>,
    attempts: number,
    ctx: { logger: Logger }
): Promise<[T, { duration: number; attempt: number; maxAttempts: number }]> {
    attempts = Math.max(1, attempts)
    for (let i = 1; i <= attempts; i++) {
        const start = Date.now()
        try {
            return [await task(), { duration: Date.now() - start, attempt: i, maxAttempts: attempts }]
        } catch (err) {
            if (i < attempts) {
                const message = err instanceof Error ? err.message : String(err)
                const details = `${message} (+${(Date.now() - start).toFixed()}ms) (attempt ${i.toFixed()}/${attempts.toFixed()})`
                ctx.logger.info(yellow(details))
                ctx.logger.debug(inspect(err))
            } else {
                throw err
            }
        }
    }
    throw new Error('unexpected error')
}
