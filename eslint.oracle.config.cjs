// Oracle lint (@tanstack/eslint-plugin-oracles). typescript-eslint does not
// support TypeScript 7 yet, so `pnpm lint:oracles` runs ESLint 9 with its own
// TypeScript 5 through `pnpm dlx`; the repository's TypeScript is unchanged.
const oracles = require("@tanstack/eslint-plugin-oracles").default;
const tsParser = require("@typescript-eslint/parser");

module.exports = [
	{ files: ["**/*.ts"], languageOptions: { parser: tsParser } },
	oracles.configs.recommended,
	oracles.configs.production,
];
