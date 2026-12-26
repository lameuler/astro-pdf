import { defineConfig } from 'vitest/config'

export default defineConfig({
    test: {
        dir: './test',
        coverage: {
            provider: 'istanbul',
            include: ['src/**/*', 'dist/**/*.js'],
            exclude: ['**/*.d.ts']
        },
        clearMocks: false, // TODO see if can redesign tests in future to not require this
        env: {
            PDF2JSON_DISABLE_LOGS: '1'
        }
    }
})
