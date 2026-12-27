import { AstroIntegrationLogger } from 'astro'
import { blue, cyan, dim, green, magenta, red, yellow } from 'kleur/colors'

export type Logger = Pick<AstroIntegrationLogger, 'debug' | 'info' | 'warn' | 'error'>

const colours = [red, yellow, green, cyan, blue, magenta]

export function makeLogger(from: AstroIntegrationLogger, index?: number): Logger {
    const copy = from.fork(from.label)
    if (typeof index === 'number' && index >= 0) {
        const prefix = `[${index.toFixed()}]`
        const colour = colours[index % colours.length]
        copy.debug = function (message: string) {
            this.debug(`${prefix} ${message}`)
        }
        copy.info = function (message: string) {
            this.fork('').info(`${dim(colour(prefix))} ${message}`)
        }
        copy.warn = function (message: string) {
            this.warn(`${prefix} ${message}`)
        }
        copy.error = function (message: string) {
            this.error(`${prefix} ${message}`)
        }
    } else {
        copy.info = copy.info.bind(copy.fork(''))
    }
    return copy
}
