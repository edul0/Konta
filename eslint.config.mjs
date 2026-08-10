const browserGlobals = Object.fromEntries([
  "window", "document", "navigator", "localStorage", "sessionStorage", "alert", "confirm",
  "setTimeout", "clearTimeout", "fetch", "URL", "URLSearchParams", "FileReader", "TextEncoder",
  "Event", "crypto", "Intl", "Date", "console"
].map((name) => [name, "readonly"]));

export default [{
  files: ["app/page.jsx", "src/main.jsx", "src/components/**/*.{js,jsx}"],
  languageOptions: {
    ecmaVersion: "latest",
    sourceType: "module",
    parserOptions: { ecmaFeatures: { jsx: true } },
    globals: browserGlobals
  },
  rules: { "no-undef": "error" }
}];
