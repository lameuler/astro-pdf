import { readFile } from 'node:fs/promises'
import { glob } from 'glob'
import { defineConfig } from 'tsdown'

async function getPackageVersion() {
    const pkg: unknown = JSON.parse(await readFile('package.json', 'utf8'))
    if (typeof pkg === 'object' && pkg !== null) {
        if ('version' in pkg && typeof pkg.version === 'string') {
            return pkg.version
        }
    }
    throw new Error('failed to read "version" from package.json')
}

export default defineConfig({
    entry: await glob('src/**/*.ts', { ignore: 'src/**/*.*.ts', posix: true }),
    outDir: 'dist',
    unbundle: true,
    clean: true,
    format: 'esm',
    platform: 'node',
    sourcemap: true,
    treeshake: true,
    fixedExtension: false, // stick to using .js instead of .mjs
    define: {
        __VERSION__: JSON.stringify(await getPackageVersion())
    },
    target: false
})
