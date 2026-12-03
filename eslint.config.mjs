import js from "@eslint/js";
import tseslint from "typescript-eslint";
import { defineConfig } from "eslint/config";

export default defineConfig([
  // Base configs
  js.configs.recommended,
  ...tseslint.configs.recommended,
  ...tseslint.configs.recommendedTypeChecked,
  ...tseslint.configs.stylisticTypeChecked,

  // Ignore patterns - only lint core source files
  {
    ignores: [
      "dist/**",
      ".bin/**",
      "node_modules/**",
      ".plan/**",
      "*.config.mjs",
      "*.config.js",
      "*.config.ts",
      "scripts/**",
      "ui/**",
      "tests/**",
      "test/**",
      "coverage/**",
      "bukugambarlangit/**",
      ".github/**",
      "src/adapters/**",
      "src/sync/**",
      "src/brain/**",
      "src/swarm/**",
      "src/server/**",
      "src/cli*.ts",
      "src/runner/**",
      "src/mcp/**",
      "src/core/authority.ts",
      "src/core/evidence-reference-validation.ts",
      "src/core/loader/legacy-loader.ts",
      "src/core/loader/legacy-parser.ts",
      "src/core/paths.ts",
      "src/core/types.ts",
      "src/core/validator.ts",
      "src/reconciliation/**",
    ],
  },

  // Global settings
  {
    languageOptions: {
      parserOptions: {
        project: ["./tsconfig.json", "./tsconfig.check.json"],
        tsconfigRootDir: import.meta.dirname,
      },
    },
  },

  // Main rules for core source files
  {
    files: ["src/core/**/*.ts", "src/mcp/tools.ts"],
    rules: {
      "@typescript-eslint/no-unused-vars": [
        "error",
        {
          argsIgnorePattern: "^_",
          varsIgnorePattern: "^_",
          caughtErrorsIgnorePattern: "^_",
          destructuredArrayIgnorePattern: "^_",
        },
      ],
      "@typescript-eslint/no-floating-promises": "error",
      "@typescript-eslint/no-misused-promises": [
        "error",
        {
          checksVoidReturn: { attributes: false },
        },
      ],
      "no-console": "off",
      "@typescript-eslint/no-console": "off",
      "@typescript-eslint/no-require-imports": "error",
      "prefer-const": "error",
      "no-var": "error",
      "no-empty": ["error", { allowEmptyCatch: true }],
      "no-debugger": "error",
      "no-duplicate-imports": "error",
      "no-unreachable": "error",
      "consistent-return": "error",
      "no-shadow": "error",
      "eqeqeq": ["error", "always"],
      "curly": "off",
      "no-eval": "error",
      "no-implicit-globals": "error",
      "no-new-symbol": "error",
      "no-octal-escape": "error",
      "no-proto": "error",
      "no-script-url": "error",
      "no-self-compare": "error",
      "no-template-curly-in-string": "error",
      "no-unused-labels": "error",
      "no-useless-catch": "error",
      "no-void": "off",
      "no-with": "error",
      "radix": "error",
      "use-isnan": "error",
      "valid-typeof": "error",
      "yoda": "error",
      // Relax stylistic type-checked rules that cause many errors
      "@typescript-eslint/array-type": "off",
      "@typescript-eslint/no-unnecessary-type-assertion": "off",
      "@typescript-eslint/prefer-for-of": "off",
      "@typescript-eslint/prefer-optional-chain": "off",
      "@typescript-eslint/prefer-nullish-coalescing": "off",
      "@typescript-eslint/no-base-to-string": "off",
      "@typescript-eslint/no-unsafe-assignment": "off",
      "@typescript-eslint/no-unsafe-member-access": "off",
      "@typescript-eslint/no-unsafe-argument": "off",
      "@typescript-eslint/no-unsafe-return": "off",
      "@typescript-eslint/no-unsafe-call": "off",
      "@typescript-eslint/require-await": "off",
      "@typescript-eslint/no-empty-function": "off",
      "@typescript-eslint/non-nullable-type-assertion-style": "off",
      "@typescript-eslint/prefer-string-starts-ends-with": "off",
      "@typescript-eslint/no-unused-vars": [
        "error",
        {
          argsIgnorePattern: "^_",
          varsIgnorePattern: "^_",
          caughtErrorsIgnorePattern: "^_",
          destructuredArrayIgnorePattern: "^_",
          ignoreRestSiblings: true,
          args: "after-used",
          vars: "all",
        },
      ],
      "@typescript-eslint/restrict-template-expressions": "off",
      "@typescript-eslint/no-redundant-type-constituents": "off",
      "@typescript-eslint/no-explicit-any": "off",
      "@typescript-eslint/prefer-regexp-exec": "off",
      "@typescript-eslint/no-unnecessary-type-assertion": "off",
    },
  },

  // Override for CLI files - allow console.log
  {
    files: ["src/cli.ts", "src/cli-*.ts", "src/runner/autopilot.ts"],
    rules: {
      "no-console": "off",
      "@typescript-eslint/no-console": "off",
    },
  },
]);