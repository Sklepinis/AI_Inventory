const v = (n) => `rgb(var(--${n}) / <alpha-value>)`;

/** @type {import('tailwindcss').Config} */
export default {
  darkMode: "class",
  content: ["./index.html", "./src/**/*.{ts,tsx}"],
  theme: {
    extend: {
      fontFamily: { sans: ["Inter", "system-ui", "Segoe UI", "Roboto", "sans-serif"] },
      borderRadius: { "2xl": "1rem", "3xl": "1.5rem" },
      boxShadow: {
        card: "0 1px 2px rgb(16 24 40 / .04), 0 8px 24px -8px rgb(16 24 40 / .08)",
        pop: "0 12px 40px -8px rgb(16 24 40 / .25)",
      },
      colors: {
        // slate is mapped to CSS variables - the scale is inverted in dark mode
        slate: Object.fromEntries([50, 100, 200, 300, 400, 500, 600, 700, 800, 900].map((n) => [n, v(`s${n}`)])),
        brand: {
          50: "#eff4ff", 100: "#dbe6fe", 200: "#bfd3fe", 400: "#7a9cf9", 500: "#4f7df5",
          600: "#3b66e8", 700: "#2f52c9", 800: "#2a45a0",
        },
      },
    },
  },
  plugins: [],
};
