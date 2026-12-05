import tseslint from "typescript-eslint";

export default [
  {
    ignores: [
      "**/dist/**",
      "**/.expo/**",
      "**/android/**",
      "**/ios/**",
      ".npm-cache/**",
      ".tools/**",
      "**/test-results/**",
    ],
  },
  ...tseslint.configs.recommended,
];
