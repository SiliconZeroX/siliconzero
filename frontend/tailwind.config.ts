import type { Config } from "tailwindcss";

export default {
  content: ["./src/**/*.{ts,tsx}"],
  theme: {
    extend: {
      fontSize: {
        xs: ["var(--type-small)", { lineHeight: "1.45" }],
        sm: ["var(--type-copy)", { lineHeight: "1.5" }],
      },
    },
  },
} satisfies Config;
