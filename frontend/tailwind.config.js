const v = (n) => `rgb(var(--${n}) / <alpha-value>)`;

/** @type {import('tailwindcss').Config} */
export default {
  darkMode: "class",
  content: ["./index.html", "./src/**/*.{ts,tsx}"],
  theme: {
    extend: {
      fontFamily: { sans: ["Plus Jakarta Sans", "system-ui", "Segoe UI", "Roboto", "sans-serif"] },
      borderRadius: { "2xl": "1rem", "3xl": "1.5rem" },
      boxShadow: {
        card: "0 1px 2px rgb(16 16 24 / .03), 0 10px 30px -12px rgb(16 16 24 / .10)",
        pop: "0 12px 40px -8px rgb(16 24 40 / .25)",
      },
      colors: {
        // slate is mapped to CSS variables - the scale is inverted in dark mode
        slate: Object.fromEntries([50, 100, 200, 300, 400, 500, 600, 700, 800, 900].map((n) => [n, v(`s${n}`)])),
        // accent (coral / rose), also variable-based so dark mode gets its own steps
        brand: Object.fromEntries([50, 100, 200, 400, 500, 600, 700, 800].map((n) => [n, v(`b${n}`)])),
        rail: v("rail"),
      },
    },
  },
  plugins: [],
};
