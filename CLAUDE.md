# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Development Commands

### Building and Development

- `pnpm build` - Build the extension using tsup
- `pnpm dev` - Build in watch mode for development
- `pnpm typecheck` - Run TypeScript type checking without emitting files
- `pnpm lint` - Run Biome linter for code quality checks
- `pnpm test` - Run tests using Vitest

### Testing

- `pnpm test` - Run all tests with Vitest
- Tests are located in the `test/` directory
- Individual test files can be run with `pnpm vitest <test-file>`

### Extension Packaging

- `pnpm pack` - Package the extension for distribution
- `pnpm publish` - Publish the extension (requires proper permissions)
- `pnpm release` - Bump version and publish

## Architecture Overview

This is a VSCode extension that enables running Hurl HTTP requests directly from the editor. The extension is built using TypeScript and the reactive-vscode framework.

### Core Components

**Main Extension (`src/index.ts`)**

- Entry point using `defineExtension()` from reactive-vscode
- Manages webview panels for displaying HTTP responses
- Handles command registration and execution
- Maintains state for last commands and responses
- Manages environment file mappings and variable providers

**Hurl Parser (`src/hurl-parser.ts`)**

- Parses Hurl CLI output into structured data
- Extracts request/response details, timings, and captures
- Formats timing data from microseconds to readable units
- Handles both verbose and very-verbose output modes

**Entry Detection (`src/hurl-entry.ts`)**

- Identifies HTTP verbs and their line positions in Hurl files
- Supports extensive HTTP methods including WebDAV verbs
- Determines which Hurl entry corresponds to cursor position

**Variable Management (`src/hurl-variables-provider.ts`, `src/manage-variables.ts`)**

- Manages inline variables and environment files
- Provides variable tree view in the sidebar
- Handles global variables from captured responses

**Utils (`src/utils.ts`)**

- Executes Hurl commands via child process
- Handles environment files and variable passing
- Manages status bar updates during execution

### Key Features

1. **Multiple Execution Modes**: Run single entries, entire files, selections, or ranges
2. **Variable System**: Support for environment files and inline variables
3. **Response Viewer**: Rich webview with syntax highlighting using PrismJS
4. **Code Lens Integration**: Inline action buttons in the editor
5. **Tree View**: Sidebar panel showing variables and their values
6. **Capture Support**: Automatically saves captured values as global variables

### Configuration

The extension uses VSCode configuration with these key settings:

- `vscode-hurl-runner.hurlPath` - Path to Hurl executable (default: "hurl")
- `vscode-hurl-runner.verboseMode` - Verbosity level ("verbose" or "very-verbose")
- `vscode-hurl-runner.captureToGlobalVariable` - Auto-save captures (default: true)

### File Structure

- `src/` - TypeScript source code
- `src/generated/` - Auto-generated metadata from package.json
- `syntaxes/` - Hurl language grammar for syntax highlighting
- `res/` - Extension icons and resources
- `test/` - Test files using Vitest
- `example/` - Sample Hurl files for testing

### Hurl Tips and Best Practices

**Dynamic Data Generation (Hurl 6.0.0+)**

- Use `{{newUuid}}` to generate UUID v4 random strings (e.g., `"email": "{{newUuid}}@test.com"`)
- Use `{{newDate}}` to generate RFC 3339 UTC date strings at current time (e.g., `date: {{newDate}}`)
- These functions eliminate the need for external data generation and variable injection

**Variable Management**

- Environment files can be selected per Hurl file for different testing contexts
- Captured values from responses automatically become global variables when enabled
- Inline variables can be managed through the sidebar tree view

### Development Notes

- Uses Biome for linting and formatting instead of ESLint/Prettier
- Built with tsup for fast TypeScript compilation
- Uses reactive-vscode framework for state management
- Webview responses use PrismJS with Tomorrow Night theme
- Extension activates only when Hurl files are opened

<!-- BEGIN @tanstack/oracles (template 4) -->

## Oracle tests

This repository tests its design with `@tanstack/oracles`. An oracle
captures the code's design as laws and enforces them against an independent
model. Work oracle first, production second.

**Who owns what.** The laws belong to the people who maintain this
repository: what the code promises, the authority for each promise, and its
limits. Propose a law, but do not adopt or change one without their
approval. The production code that the oracles own is yours. Whenever you
change it, do a good job, not a minimal or lazy one: the fast, small,
elegant version, as an optimizing compiler for the oracle would write it.
Anything that keeps every oracle passing is allowed, so a big refactor is
fine when it makes the code better; the oracle is the review. Keep it in
proportion to the task: improve the code the work touches, and when you see
a larger win elsewhere, offer it instead of turning the task into a long
optimization project.

**How the work goes.**

- **Probe first.** Before you propose anything, call the real code with
  small scripts and show what they print. Every law and every finding comes
  with a probe that can be rerun.
- **Propose the laws, then build only the approved ones.** Each law is a
  "For every …" sentence with where its promise is written: the docs, a
  test, or a maintainer's decision. A question nobody has decided is fine:
  state it as a limit.
- **Red first, like TDD, but the oracle goes red.** A bug becomes a law and
  a history that fail on the unchanged code. Then fix production at once,
  and show the run going green.
- **Never weaken or quarantine an oracle:** no skip, no `test.fails`, no
  loosened expectation, no switch that turns a check off.
- **Build the strongest model the laws need.** Compare every observable
  result they speak about. The model states the rule a user relies on,
  never the code's algorithm, even when the docs describe that algorithm.
  Give each law a calibration: a wrong answer the check must reject.
- **Run the oracles only through the gap check, never Vitest alone.** It
  prints each test file's result first, then each gap as it is judged, and
  ends with one `oracle-gaps: done` line. A run
  can take minutes: start it in the background with output to a log at a
  path of its own (never a fixed path under `/tmp`), and read the new lines
  every few seconds, acting on a failure first. Stop a
  run only by the process ID you recorded, never by name.
- **Green is not done.** A gap is a change to the owned code that no law
  notices. There are no equivalent mutants: never call one equivalent.
  Widen the histories or the check until the oracle sees it, and keep going
  until a bug or a design question turns up.
- **Report classes of bugs:** the rule broken, and the measured share of
  generated inputs that break it. Never call one minor.

**Skills.**

- To explore an area of the code (or the whole repository), find where an
  oracle would help, or propose a new one, read
  `node_modules/@tanstack/oracles/skills/oracles-explore/SKILL.md` in full
  and follow it.
- Before you create or change an oracle, or change production code that an
  oracle owns, read `node_modules/@tanstack/oracles/skills/oracles-design/SKILL.md`
  in full and follow it.
- Before you review oracle work, read
  `node_modules/@tanstack/oracles/skills/oracles-review/SKILL.md` in full.
- Before you act on review findings, read
  `node_modules/@tanstack/oracles/skills/oracles-evaluate-review/SKILL.md` in
  full.
- Lint each oracle file and each changed production file after you edit it.
  Fix every report. Do not disable a rule.
- Typecheck each oracle file after you edit it (Vitest strips types without
  checking them).
- Oracle files: `test/*oracle*.test.ts`. Gap check: `pnpm test:oracles`
  (`oracle-gaps --package . --source src/hurl-entry.ts,src/hurl-code-lens-provider.ts --seed 20261205`).
  Oracle lint: `pnpm lint:oracles` (ESLint 9 with its own TypeScript 5,
  because typescript-eslint does not support this repository's TypeScript 7).

<!-- END @tanstack/oracles -->
