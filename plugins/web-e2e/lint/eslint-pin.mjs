/** The ESLint, by its exact version, that the tests linting with the MSW preset run through npx. */
export const ESLINT = 'eslint@10.13.0'

/** The ESLint plugins the react pack's test preset takes rules from, at the versions the wizard installs. */
export const TEST_LINTERS = ['eslint-plugin-testing-library@7.16.3', '@vitest/eslint-plugin@1.6.28', 'eslint-plugin-playwright@2.12.3']

/** The ESLint plugin the react pack's styling preset reads class names with, at the version the wizard installs, and a Tailwind for it to load. */
export const THEME_LINTER = ['eslint-plugin-better-tailwindcss@4.12.0', 'tailwindcss@4']
